import { errorMessage } from '../lib/errors';
import { useReleaseControls } from '../components/ReleaseControlsGate';
import { MESSAGING_PAUSED_MESSAGE } from '../lib/releaseControls';
import { useIsFocused } from '@react-navigation/native';
import { LIMITS } from '../constants/limits';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  View,
  Text,
  StyleSheet,
  TextInput,
  FlatList,
  KeyboardAvoidingView,
  Keyboard,
  Platform,
  Animated,
  PanResponder,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Screen from '../components/layout/Screen';
import ScreenHeader from '../components/layout/ScreenHeader';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import HeaderIconButton from '../components/layout/HeaderIconButton';
import * as Crypto from 'expo-crypto';
import { COLORS, SIZES, FONTS } from '../constants/theme';
import { Message, RootStackParamList } from '../types';
import ReportModal from '../components/ReportModal';
import PressableScale from '../components/PressableScale';
import ActivitySpinner from '../components/ActivitySpinner';
import ErrorState from '../components/ErrorState';
import Avatar from '../components/Avatar';
import RemoteImage from '../components/RemoteImage';
import { invitePushPermission } from '../lib/push/invitation';
import { haptics } from '../lib/haptics';
import { useAuth } from '../context/AuthContext';
import { useMessages, useSendMessage, useReadReceipts, useComposer, useMessageReactions, reactionsWithChoice } from '../hooks/useMessages';
import { useCreateReport } from '../hooks/useReports';
import { useBlockUser } from '../hooks/useBlocks';
import { useProfile } from '../hooks/useProfile';
import { formatClockTime } from '../lib/timeAgo';
import { formatPrice } from '../lib/formatPrice';
import { useReducedMotion } from '../hooks/useReducedMotion';
import MessageActions, { REACTIONS } from '../components/chat/MessageActions';
import ReplyGesture from '../components/chat/ReplyGesture';

type Props = NativeStackScreenProps<RootStackParamList, 'Chat'>;

// Messages closer together than this are one visual burst: tight spacing, a
// single clock time under the last bubble. At or past it, extra headroom.
const GROUP_GAP_MS = 2 * 60 * 1000;
// iMessage-style swipe: dragging left shifts every bubble by up to this many
// px, exposing each message's own clock time in the right gutter.
const TIME_REVEAL = 68;

// Space between the message field and whatever is below it: the keyboard when
// it is open, the home indicator's clearance spacer when it is closed. Closed,
// the total is max(inset, this) — unchanged from before the spacer existed.
const INPUT_BAR_BOTTOM_GAP = 10;

type ChatItem = {
  message: Message;
  // >= GROUP_GAP_MS since the previous message — starts a new burst.
  gapBefore: boolean;
  senderChanged: boolean;
  // Last message of its burst — carries the burst's inline timestamp.
  showTime: boolean;
};

export default function ChatScreen(props: Props) {
  const { partnerId, listingId } = props.route.params;
  return <ChatThread key={`${partnerId}/${listingId ?? ''}`} {...props} />;
}

function ChatThread({ navigation, route }: Props) {
  const insets = useSafeAreaInsets();
  const {
    listingId,
    partnerId,
    partner,
    listingTitle,
    listingPrice,
    listingIsTrade,
    listingIsFree,
    listingThumbUrl,
    draftMessage,
    draftNonce,
  } = route.params;
  const { user } = useAuth();

  // The thread is the (listing, person) pair (0051): only the messages about
  // this listing, so the same seller's other listings are their own chats.
  // listingId therefore selects the thread as much as partnerId does — it is
  // not just banner context — and it is stamped onto every send from here.
  //
  // This screen is the one place the *person* is the headline: the inbox row
  // this was opened from is labelled with the listing, and the partner's name
  // first appears in the header below.
  const focused = useIsFocused();
  const { data: messages, discard, isPending, isError, error: loadError, refetch } = useMessages(partnerId, listingId, focused);
  // Full profile for the header's tap-through to the partner's SellerProfile
  // page (the route needs a whole SellerProfile, not just the Contact we have).
  const { data: partnerProfile } = useProfile(partnerId);
  const items = useMemo<ChatItem[]>(
    () =>
      messages.map((m, i) => {
        const at = new Date(m.createdAt).getTime();
        const prev = messages[i - 1];
        const next = messages[i + 1];
        return {
          message: m,
          senderChanged: prev != null && prev.senderId !== m.senderId,
          gapBefore: prev != null && at - new Date(prev.createdAt).getTime() >= GROUP_GAP_MS,
          showTime: next == null || new Date(next.createdAt).getTime() - at >= GROUP_GAP_MS,
        };
      }),
    [messages],
  );
  const sendMessage = useSendMessage();
  const reaction = useMessageReactions(partnerId, listingId, focused);
  const reduced = useReducedMotion();
  const messageLookup = useMemo(() => new Map(messages.map(message => [message.id, message])), [messages]);
  useReadReceipts(partnerId, listingId, messages, focused);
  const createReport = useCreateReport();
  const blockUser = useBlockUser();
  // Seed the composer from an optional draft (e.g. the listing "Make offer"
  // shortcut) so the buyer lands on the thread with the message ready to send.
  const [inputText, setInputText] = useComposer(partnerId, listingId);
  const [reportVisible, setReportVisible] = useState(false);
  const listRef = useRef<FlatList<ChatItem>>(null);
  const inputRef = useRef<TextInput>(null);
  const nearEnd = useRef(true);
  const focusAfterSheet = useRef(false);
  const jumpTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const jumpRetried = useRef(false);
  const [replyId, setReplyId] = useState<string>();
  const [actionId, setActionId] = useState<string>();
  const [actionsOpen, setActionsOpen] = useState(false);
  const replyTarget = replyId ? messageLookup.get(replyId) : undefined;
  const actionMessage = actionId ? messageLookup.get(actionId) : undefined;
  const author = useCallback((senderId: string) => senderId === user?.id ? 'You' : partner.name, [user?.id, partner.name]);

  const beginReply = useCallback((id: string) => {
    haptics.tap();
    setReplyId(id);
    inputRef.current?.focus();
  }, []);

  const openActions = useCallback((id: string) => {
    haptics.tap();
    Keyboard.dismiss();
    setActionId(id);
    setActionsOpen(true);
  }, []);

  const closeActions = useCallback(() => setActionsOpen(false), []);
  const onActionsClosed = useCallback(() => {
    setActionId(undefined);
    if (focusAfterSheet.current) {
      focusAfterSheet.current = false;
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, []);

  const jumpToQuote = useCallback((index: number) => {
    clearTimeout(jumpTimer.current);
    jumpRetried.current = false;
    nearEnd.current = false;
    listRef.current?.scrollToIndex({ index, animated: !reduced, viewPosition: 0.5 });
  }, [reduced]);

  useEffect(() => () => clearTimeout(jumpTimer.current), []);


  // When this thread is already in the navigation
  // stack and React Navigation just updates params (Chat → View listing → Make
  // offer re-targets the existing screen), re-seed with the new draft so the
  // offer template isn't silently dropped. draftNonce is in the deps so a repeat
  // tap with the *same* draft string still re-fires this.
  useEffect(() => {
    if (draftMessage) setInputText(draftMessage);
  }, [draftMessage, draftNonce]);

  const controls = useReleaseControls();
  const handleSend = () => {
    const text = inputText.trim();
    if (!text) return;
    if (controls?.messaging_paused) {
      Alert.alert(MESSAGING_PAUSED_MESSAGE);
      return;
    }
    haptics.tap();
    setInputText('');
    setReplyId(undefined);
    nearEnd.current = true;
    const senderId = user?.id;
    sendMessage.mutate({
      id: Crypto.randomUUID(), listingId, receiverId: partnerId, body: text,
      ...(replyTarget && { replyToId: replyTarget.id }),
    }, { onSuccess: () => { if (senderId) void invitePushPermission('message', senderId); } });
  };

  // Only offered when the thread has a listing we can still show (title
  // present means the row is visible under RLS) — ListingDetail loads by id.
  const canViewListing = listingId !== null && listingTitle != null;
  const price = listingPrice == null ? null
    : formatPrice({ price: listingPrice, isFree: listingIsFree, isTrade: listingIsTrade });
  const handleViewListing = () => {
    if (listingId === null) return;
    haptics.tap();
    navigation.navigate('ListingDetail', { listingId });
  };

  // Read receipt, iMessage-style: only under the newest of my sent messages
  // the partner has opened. Realtime UPDATEs flip readAt in the cache, so this
  // moves live while the thread is open.
  const lastReadSentId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i];
      if (m.senderId === user?.id && m.readAt !== null) return m.id;
    }
    return null;
  }, [messages, user?.id]);

  // Swipe-to-reveal, iMessage-style: one shared offset drives every row's
  // translateX and the gutter times' opacity. The responder only claims
  // decisively horizontal leftward drags, so vertical scrolling stays native.
  const revealX = useRef(new Animated.Value(0)).current;
  const gutterOpacity = revealX.interpolate({
    inputRange: [-TIME_REVEAL, 0],
    outputRange: [1, 0],
  });
  const panResponder = useMemo(() => {
    const springBack = () =>
      Animated.spring(revealX, { toValue: 0, bounciness: 4, useNativeDriver: true }).start();
    return PanResponder.create({
      onMoveShouldSetPanResponder: (_evt, g) =>
        g.dx < -12 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
      onPanResponderMove: (_evt, g) =>
        revealX.setValue(Math.max(-TIME_REVEAL, Math.min(0, g.dx))),
      onPanResponderRelease: springBack,
      onPanResponderTerminate: springBack,
    });
  }, [revealX]);

  const renderMessage = useCallback(
    ({ item }: { item: ChatItem }) => {
      const { message, gapBefore, senderChanged, showTime } = item;
      const sent = message.senderId === user?.id;
      const showRead = message.id === lastReadSentId;
      const canInteract = !message.delivery;
      const quote = message.replyToId ? messageLookup.get(message.replyToId) ?? message.replyPreview : null;
      const quoteIndex = quote ? items.findIndex(entry => entry.message.id === message.replyToId) : -1;
      const reactions = reaction.isPending && reaction.variables.messageId === message.id && user
        ? reactionsWithChoice(message, user.id, reaction.variables.emoji)
        : message.reactions ?? [];
      const ownReaction = reactions.some(entry => entry.userId === user?.id);
      const reactionGroups = REACTIONS.flatMap(entry => {
        const count = reactions.filter(value => value.emoji === entry.emoji).length;
        return count ? [{ ...entry, count }] : [];
      });
      const quoteContent = quote && (
        <>
          <Text style={[styles.quoteTitle, sent && styles.quoteOnSent]} numberOfLines={1}>{author(quote.senderId)}</Text>
          <Text style={[styles.quoteText, sent && styles.quoteOnSent]} numberOfLines={2}>{quote.body}</Text>
        </>
      );
      return (
        <View style={[styles.bubbleWrap, gapBefore ? styles.groupGap : senderChanged ? styles.senderGap : null]}>
          {/* Only sent bubbles slide with the swipe (iMessage behavior);
              received bubbles stay anchored to the left edge. */}
          <Animated.View
            style={[
              sent ? styles.bubbleWrapSent : styles.bubbleWrapReceived,
              sent ? { transform: [{ translateX: revealX }] } : null,
            ]}
          >
            <ReplyGesture reduced={reduced} sent={sent} onReply={canInteract ? () => beginReply(message.id) : undefined}>
              <View style={[styles.bubble, sent ? styles.bubbleSent : styles.bubbleReceived]}>
                {quoteIndex >= 0 && quote ? (
                  <PressableScale
                    style={[styles.quote, sent && styles.quoteBorderOnSent]}
                    accessibilityRole="button"
                    accessibilityLabel={`Original message from ${author(quote.senderId)}. ${quote.body}`}
                    onPress={() => jumpToQuote(quoteIndex)}
                  >{quoteContent}</PressableScale>
                ) : message.replyToId ? (
                  <View style={[styles.quote, sent && styles.quoteBorderOnSent]}>
                    {quoteContent ?? <Text style={[styles.quoteText, sent && styles.quoteOnSent]}>Original message unavailable</Text>}
                  </View>
                ) : null}
                <PressableScale
                  style={styles.messageBody}
                  scaleTo={0.98}
                  disabled={!canInteract}
                  accessibilityRole={canInteract ? 'button' : undefined}
                  accessibilityLabel={message.body}
                  accessibilityHint={canInteract ? 'Reply or react to this message' : undefined}
                  onLongPress={() => openActions(message.id)}
                  onPress={() => openActions(message.id)}
                >
                  <Text style={[styles.bubbleText, sent && styles.bubbleTextSent]}>{message.body}</Text>
                </PressableScale>
              </View>
              {reactionGroups.length > 0 && (
                <PressableScale
                  style={[styles.reactionBadge, ownReaction && styles.reactionBadgeSelected]}
                  accessibilityRole="button"
                  accessibilityLabel={reactionGroups.map(({ name, count }) => `${count} ${name}`).join(', ')}
                  accessibilityHint="Change your reaction"
                  onPress={() => openActions(message.id)}
                >
                  {reactionGroups.map(({ emoji, count }) => (
                    <Text key={emoji} style={styles.reactionBadgeText}>{emoji}{count > 1 ? ` ${count}` : ''}</Text>
                  ))}
                </PressableScale>
              )}
            </ReplyGesture>
            {message.delivery === 'sending' && <Text style={styles.timestamp}>Sending…</Text>}
            {message.delivery === 'failed' && (
              <View>
                <Text style={styles.failure}>{message.failure}</Text>
                <View style={styles.retryActions}>
                  <PressableScale accessibilityRole="button" onPress={() => sendMessage.mutate({
                    id: message.id, listingId, receiverId: partnerId, body: message.body,
                    ...(message.replyToId && { replyToId: message.replyToId }),
                  })}>
                    <Text style={[styles.action, { color: COLORS.primary }]}>Retry</Text>
                  </PressableScale>
                  <PressableScale accessibilityRole="button" onPress={() => discard(message.id)}>
                    <Text style={styles.action}>Discard</Text>
                  </PressableScale>
                </View>
              </View>
            )}
            {(showTime || showRead) && (
              <Text style={styles.timestamp}>
                {showTime ? formatClockTime(message.createdAt) : ''}
                {showTime && showRead ? ' · ' : ''}
                {showRead ? 'Read' : ''}
              </Text>
            )}
          </Animated.View>
          {/* Slides in from past the right edge on its own, so it works for
              the anchored received rows too. */}
          <Animated.View
            style={[
              styles.gutterTimeWrap,
              { opacity: gutterOpacity, transform: [{ translateX: revealX }] },
            ]}
            pointerEvents="none"
          >
            <Text style={styles.gutterTimeText}>{formatClockTime(message.createdAt)}</Text>
          </Animated.View>
        </View>
      );
    },
    [user, lastReadSentId, revealX, gutterOpacity, sendMessage, discard, listingId, partnerId,
      messageLookup, items, author, reduced, reaction.isPending, reaction.variables, beginReply, jumpToQuote, openActions],
  );

  return (
    <Screen background="surface">
      <ScreenHeader
        onBack={() => navigation.goBack()}
        bordered
        titleContent={
          <PressableScale
            style={styles.headerIdentity}
            disabled={!partnerProfile}
            accessibilityState={{ disabled: !partnerProfile }}
            onPress={() => {
              // partnerProfile is null while loading or when RLS hides the
              // profile (blocked/deleted) — no profile page to open then.
              if (!partnerProfile) return;
              haptics.tap();
              navigation.navigate('SellerProfile', { seller: partnerProfile, fromChat: true });
            }}
            scaleTo={0.97}
            accessibilityRole="button"
            accessibilityLabel={`View ${partner.name}'s profile`}
          >
            <Avatar
              url={partner.avatarUrl}
              initials={partner.initials}
              color={COLORS.primarySoft}
              size={36}
              textStyle={styles.headerAvatarText}
            />
            <View style={styles.headerInfo}>
              <Text style={styles.headerName} numberOfLines={1} maxFontSizeMultiplier={1.5}>{partner.name}</Text>
            </View>
          </PressableScale>
        }
        trailing={
          <HeaderIconButton plain icon="ellipsis-horizontal" color={COLORS.text} size={22}
            accessibilityLabel="Report or block" onPress={() => setReportVisible(true)} />
        }
      />

      {listingTitle != null && (
        <PressableScale
          style={styles.listingBanner}
          onPress={handleViewListing}
          disabled={!canViewListing}
          accessible={canViewListing}
          accessibilityRole={canViewListing ? 'button' : undefined}
          accessibilityLabel={canViewListing ? 'View listing' : undefined}
          accessibilityValue={canViewListing ? { text: [listingTitle, price].filter(Boolean).join(', ') } : undefined}
          scaleTo={0.98}
        >
          {listingThumbUrl ? (
            <RemoteImage
              uri={listingThumbUrl}
              style={styles.listingThumb}
              contentFit="cover"
              accessibilityIgnoresInvertColors
            />
          ) : (
            <View style={styles.listingThumb} />
          )}
          <View style={styles.listingInfo}>
            <Text style={styles.listingTitle} numberOfLines={2}>{listingTitle}</Text>
            {price && <Text style={styles.listingPrice}>{price}</Text>}
          </View>
          {canViewListing && <Ionicons name="chevron-forward" size={18} color={COLORS.textSecondary} />}
        </PressableScale>
      )}

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={0}
      >
        {/* Messages */}
        {isPending && !items.length ? (
          <ActivitySpinner style={styles.centerFill} />
        ) : isError && !items.length ? (
          <ErrorState message={errorMessage(loadError, "Couldn't load messages.")} onRetry={() => refetch()} />
        ) : (
          <View style={styles.centerFill} {...panResponder.panHandlers}>
            <FlatList
              ref={listRef}
              data={items}
              ListHeaderComponent={isError ? (
                <ErrorState message={errorMessage(loadError)} onRetry={() => refetch()} />
              ) : null}
              ListEmptyComponent={listingId ? (
                <View style={styles.safetyCard}>
                  <Ionicons accessibilityElementsHidden importantForAccessibility="no"
                    name="shield-checkmark-outline" size={22} color={COLORS.primary} />
                  <View style={styles.safetyCopy}>
                    <Text style={styles.safetyTitle} accessibilityRole="header">Meet safely</Text>
                    <Text style={styles.safetyText}>
                      Choose a public campus spot, such as a library lobby or the student centre.
                      Keep plans in Axis and check the item before you pay.
                    </Text>
                  </View>
                </View>
              ) : null}
              renderItem={renderMessage}
              keyExtractor={item => item.message.id}
              contentContainerStyle={styles.messageList}
              showsVerticalScrollIndicator={false}
              keyboardDismissMode="interactive"
              // The gutter times sit past each row's right edge; Android's
              // default clipping would cut them off mid-swipe.
              removeClippedSubviews={false}
              style={styles.centerFill}
              keyboardShouldPersistTaps="handled"
              onScroll={({ nativeEvent: { contentOffset, contentSize, layoutMeasurement } }) => {
                nearEnd.current = contentSize.height - contentOffset.y - layoutMeasurement.height < 48;
              }}
              onScrollBeginDrag={() => clearTimeout(jumpTimer.current)}
              onScrollToIndexFailed={({ index, averageItemLength }) => {
                listRef.current?.scrollToOffset({ offset: index * averageItemLength, animated: false });
                if (!jumpRetried.current) {
                  jumpRetried.current = true;
                  jumpTimer.current = setTimeout(() => {
                    listRef.current?.scrollToIndex({ index, animated: !reduced, viewPosition: 0.5 });
                  }, 120);
                }
              }}
              onContentSizeChange={() => {
                if (nearEnd.current) listRef.current?.scrollToEnd({ animated: false });
              }}
            />
          </View>
        )}

        {/* Input bar. Its bottom padding is only the gap it wants above the
            keyboard; the home-indicator clearance is the spacer below the
            KeyboardAvoidingView,
  Keyboard, where the keyboard covers it. */}
        {replyTarget && (
          <View style={styles.composerQuote}>
            <View style={styles.composerExcerpt}>
              <Text style={styles.quoteTitle} numberOfLines={1}>
                {replyTarget.senderId === user?.id ? 'Replying to yourself' : `Replying to ${partner.name}`}
              </Text>
              <Text style={styles.quoteText} numberOfLines={2}>{replyTarget.body}</Text>
            </View>
            <HeaderIconButton icon="close" plain accessibilityLabel="Cancel reply" onPress={() => setReplyId(undefined)} />
          </View>
        )}
        {reaction.isError && <Text accessibilityRole="alert" style={styles.reactionError}>Couldn’t save your reaction. Try again.</Text>}
        <View style={[styles.inputBar, { paddingBottom: INPUT_BAR_BOTTOM_GAP }]}>
          <TextInput
            ref={inputRef}
            style={styles.textInput}
            value={inputText}
            maxLength={LIMITS.message}
            onChangeText={setInputText}
            placeholder="Message..."
            placeholderTextColor={COLORS.textMuted}
            multiline
          />
          <PressableScale
            style={[styles.sendBtn, inputText.trim() ? styles.sendBtnActive : null]}
            onPress={handleSend}
            disabled={!inputText.trim()}
            scaleTo={0.9}
            accessibilityLabel="Send message"
            accessibilityRole="button"
            accessibilityState={{ disabled: !inputText.trim() }}
          >
            <Ionicons
              name="arrow-up"
              size={19}
              color={inputText.trim() ? COLORS.white : COLORS.textMuted}
            />
          </PressableScale>
        </View>
      </KeyboardAvoidingView>
      {/* Home-indicator clearance, outside the KeyboardAvoidingView on purpose.
          Inside it, this padding rode up with the input bar when the keyboard
          opened and became a dead ~24pt gap between the field and the keys —
          the keyboard already covers the home indicator. Out here the keyboard
          simply covers it. The input bar's colour, so a closed keyboard shows
          one continuous bar. */}
      <View
        style={{
          height: Math.max(insets.bottom, INPUT_BAR_BOTTOM_GAP) - INPUT_BAR_BOTTOM_GAP,
          backgroundColor: COLORS.white,
        }}
      />
      <MessageActions
        visible={actionsOpen}
        body={actionMessage?.body}
        ownReaction={actionMessage?.reactions?.find(entry => entry.userId === user?.id)?.emoji}
        reactionPending={reaction.isPending}
        onClose={closeActions}
        onClosed={onActionsClosed}
        onReply={() => {
          if (!actionMessage) return;
          haptics.tap();
          setReplyId(actionMessage.id);
          focusAfterSheet.current = true;
          closeActions();
        }}
        onReact={(emoji) => {
          if (!actionMessage) return;
          haptics.tap();
          reaction.mutate({ messageId: actionMessage.id, emoji });
          closeActions();
        }}
      />
      <ReportModal
        visible={reportVisible}
        target="chat"
        targetName={partner.name}
        onClose={() => setReportVisible(false)}
        onSubmit={(reason, note) =>
          createReport.mutateAsync({
            targetType: 'chat',
            targetUserId: partnerId,
            targetListingId: listingId ?? undefined,
            reason,
            note,
          })
        }
        onBlock={() => blockUser.mutateAsync(partnerId)}
        // messages_select_participant (0002) has no block check, so the open
        // thread would keep showing their messages. The inbox drops it.
        onBlocked={() => navigation.goBack()}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  headerIdentity: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  headerAvatarText: {
    color: COLORS.primary,
    fontSize: SIZES.md,
    fontFamily: FONTS.bold,
  },
  headerInfo: {
    flex: 1,
  },
  headerName: {
    fontSize: SIZES.base,
    fontFamily: FONTS.bold,
    color: COLORS.text,
  },
  listingBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginHorizontal: 16,
    marginTop: 10,
    borderRadius: 17,
    borderCurve: 'continuous',
    backgroundColor: COLORS.surfaceAlt,
    gap: 12,
  },
  listingThumb: {
    width: 44,
    height: 44,
    borderRadius: SIZES.borderRadiusSm,
    borderCurve: 'continuous',
    backgroundColor: COLORS.surfaceAlt,
  },
  listingInfo: {
    flex: 1,
  },
  listingTitle: {
    fontSize: SIZES.base,
    fontFamily: FONTS.semibold,
    color: COLORS.text,
  },
  listingPrice: {
    fontSize: SIZES.md,
    color: COLORS.textMuted,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  failure: { color: COLORS.error, fontSize: SIZES.md },
  retryActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 24 },
  action: { fontFamily: FONTS.semibold, color: COLORS.text, fontSize: SIZES.base },
  centerFill: {
    flex: 1,
  },
  messageList: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 12,
  },
  safetyCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    padding: 16,
    marginBottom: 12,
    borderRadius: SIZES.borderRadiusLg,
    borderCurve: 'continuous',
    backgroundColor: COLORS.primaryTint,
  },
  safetyCopy: { flex: 1, gap: 4 },
  safetyTitle: { fontFamily: FONTS.semibold, fontSize: SIZES.base, color: COLORS.primaryDark },
  safetyText: { fontSize: SIZES.md, color: COLORS.text },
  bubbleWrap: {
    marginBottom: 3,
  },
  // Extra headroom when a burst ends (>= GROUP_GAP_MS since the previous
  // message) — the visual paragraph break between conversations.
  senderGap: { marginTop: 7 },
  groupGap: {
    marginTop: 14,
  },
  // Hidden past the row's right edge; the swipe slides it left by TIME_REVEAL
  // (along with the sent bubbles) so it lands flush with the content edge.
  gutterTimeWrap: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    right: -TIME_REVEAL,
    width: TIME_REVEAL,
    justifyContent: 'center',
    alignItems: 'center',
  },
  gutterTimeText: {
    fontSize: SIZES.xs,
    color: COLORS.textMuted,
    fontVariant: ['tabular-nums'],
  },
  bubbleWrapSent: {
    alignItems: 'flex-end',
  },
  bubbleWrapReceived: {
    alignItems: 'flex-start',
  },
  bubble: {
    maxWidth: '75%',
    borderRadius: 18,
    borderCurve: 'continuous',
    overflow: 'hidden',
  },
  messageBody: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 14, paddingVertical: 10 },
  quote: {
    borderLeftWidth: 2, borderLeftColor: COLORS.primary, marginTop: 8, marginHorizontal: 10,
    paddingHorizontal: 8, paddingVertical: 4, borderRadius: 7, backgroundColor: COLORS.primarySoft,
  },
  quoteBorderOnSent: { borderLeftColor: COLORS.white, backgroundColor: 'rgba(255,255,255,0.14)' },
  quoteTitle: { fontSize: SIZES.md, fontFamily: FONTS.semibold, color: COLORS.primary },
  quoteText: { fontSize: SIZES.md, color: COLORS.textSecondary, marginTop: 2 },
  quoteOnSent: { color: COLORS.white },
  reactionBadge: {
    flexDirection: 'row', gap: 3, borderRadius: 14, borderCurve: 'continuous',
    minHeight: 32, alignItems: 'center', paddingHorizontal: 7, marginTop: 2,
    borderWidth: StyleSheet.hairlineWidth, borderColor: COLORS.separator, backgroundColor: COLORS.surfaceAlt,
  },
  reactionBadgeSelected: { backgroundColor: COLORS.primarySoft, borderColor: COLORS.primary },
  reactionBadgeText: { color: COLORS.primary, fontSize: SIZES.md, fontFamily: FONTS.semibold },
  composerQuote: {
    flexDirection: 'row', alignItems: 'center', marginHorizontal: 16, marginBottom: 6,
    paddingVertical: 4, paddingHorizontal: 8, borderLeftWidth: 2, borderLeftColor: COLORS.primary,
    borderRadius: 8, backgroundColor: COLORS.primaryTint,
  },
  composerExcerpt: { flex: 1, paddingLeft: 2 },
  reactionError: { color: COLORS.error, fontSize: SIZES.md, marginHorizontal: 16, marginBottom: 6 },
  bubbleSent: {
    backgroundColor: COLORS.primary,
    borderBottomRightRadius: 4,
  },
  bubbleReceived: {
    backgroundColor: COLORS.primaryTint,
    borderBottomLeftRadius: 4,
  },
  bubbleText: {
    fontSize: SIZES.base,
    color: COLORS.text,
    lineHeight: 21,
  },
  bubbleTextSent: {
    color: COLORS.white,
  },
  timestamp: {
    fontSize: SIZES.xs,
    color: COLORS.textMuted,
    marginTop: 4,
    marginHorizontal: 2,
  },
  inputBar: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingHorizontal: 16,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.separator,
    gap: 8,
    backgroundColor: COLORS.white,
  },
  textInput: {
    flex: 1,
    minHeight: 44,
    textAlignVertical: 'center',
    borderRadius: 22,
    borderCurve: 'continuous',
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: SIZES.base,
    color: COLORS.text,
    maxHeight: 120,
    backgroundColor: COLORS.surfaceAlt,
  },
  sendBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: COLORS.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendBtnActive: {
    backgroundColor: COLORS.primary,
  },
});
