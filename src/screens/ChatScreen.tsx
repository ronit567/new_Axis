import { errorMessage } from '../lib/errors';
import { useIsFocused } from '@react-navigation/native';
import { LIMITS } from '../constants/limits';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  FlatList,
  KeyboardAvoidingView,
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
import { haptics } from '../lib/haptics';
import { useAuth } from '../context/AuthContext';
import { useMessages, useSendMessage, useReadReceipts, useComposer } from '../hooks/useMessages';
import { useCreateReport } from '../hooks/useReports';
import { useBlockUser } from '../hooks/useBlocks';
import { useProfile } from '../hooks/useProfile';
import { formatClockTime } from '../lib/timeAgo';
import { formatPrice } from '../lib/formatPrice';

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
  // Last message of its burst — carries the burst's inline timestamp.
  showTime: boolean;
};

export default function ChatScreen({ navigation, route }: Props) {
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
          gapBefore: prev != null && at - new Date(prev.createdAt).getTime() >= GROUP_GAP_MS,
          showTime: next == null || new Date(next.createdAt).getTime() - at >= GROUP_GAP_MS,
        };
      }),
    [messages],
  );
  const sendMessage = useSendMessage();
  useReadReceipts(partnerId, listingId, messages, focused);
  const createReport = useCreateReport();
  const blockUser = useBlockUser();
  // Seed the composer from an optional draft (e.g. the listing "Make offer"
  // shortcut) so the buyer lands on the thread with the message ready to send.
  const [inputText, setInputText] = useComposer(partnerId, listingId);
  const [reportVisible, setReportVisible] = useState(false);
  const listRef = useRef<FlatList<ChatItem>>(null);

  // When this thread is already in the navigation
  // stack and React Navigation just updates params (Chat → View listing → Make
  // offer re-targets the existing screen), re-seed with the new draft so the
  // offer template isn't silently dropped. draftNonce is in the deps so a repeat
  // tap with the *same* draft string still re-fires this.
  useEffect(() => {
    if (draftMessage) setInputText(draftMessage);
  }, [draftMessage, draftNonce]);

  const handleSend = () => {
    const text = inputText.trim();
    if (!text) return;
    haptics.tap();
    setInputText('');
    sendMessage.mutate({ id: Crypto.randomUUID(), listingId, receiverId: partnerId, body: text });
    setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 80);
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
      const { message, gapBefore, showTime } = item;
      const sent = message.senderId === user?.id;
      const showRead = message.id === lastReadSentId;
      return (
        <View style={[styles.bubbleWrap, gapBefore ? styles.groupGap : null]}>
          {/* Only sent bubbles slide with the swipe (iMessage behavior);
              received bubbles stay anchored to the left edge. */}
          <Animated.View
            style={[
              sent ? styles.bubbleWrapSent : styles.bubbleWrapReceived,
              sent ? { transform: [{ translateX: revealX }] } : null,
            ]}
          >
            <View style={[styles.bubble, sent ? styles.bubbleSent : styles.bubbleReceived]}>
              <Text style={[styles.bubbleText, sent && styles.bubbleTextSent]}>{message.body}</Text>
            </View>
            {message.delivery === 'sending' && <Text style={styles.timestamp}>Sending…</Text>}
            {message.delivery === 'failed' && (
              <View>
                <Text style={styles.failure}>{message.failure}</Text>
                <View style={styles.retryActions}>
                  <PressableScale accessibilityRole="button" onPress={() => sendMessage.mutate({
                    id: message.id, listingId, receiverId: partnerId, body: message.body,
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
    [user?.id, lastReadSentId, revealX, gutterOpacity, sendMessage, discard, listingId, partnerId],
  );

  return (
    <Screen background="surface">
      <ScreenHeader
        onBack={() => navigation.goBack()}
        variant="large"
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
              <Text style={styles.headerName} numberOfLines={1}>{partner.name}</Text>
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
              renderItem={renderMessage}
              keyExtractor={item => item.message.id}
              contentContainerStyle={styles.messageList}
              showsVerticalScrollIndicator={false}
              keyboardDismissMode="interactive"
              // The gutter times sit past each row's right edge; Android's
              // default clipping would cut them off mid-swipe.
              removeClippedSubviews={false}
              style={styles.centerFill}
              onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: false })}
            />
          </View>
        )}

        {/* Input bar. Its bottom padding is only the gap it wants above the
            keyboard; the home-indicator clearance is the spacer below the
            KeyboardAvoidingView, where the keyboard covers it. */}
        <View style={[styles.inputBar, { paddingBottom: INPUT_BAR_BOTTOM_GAP }]}>
          <TextInput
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
      <ReportModal
        visible={reportVisible}
        target="chat"
        targetName={partner.name}
        onClose={() => setReportVisible(false)}
        onSubmit={(reason) =>
          createReport.mutateAsync({
            targetType: 'chat',
            targetUserId: partnerId,
            targetListingId: listingId ?? undefined,
            reason,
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
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.separator,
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
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 12,
  },
  bubbleWrap: {
    marginBottom: 3,
  },
  // Extra headroom when a burst ends (>= GROUP_GAP_MS since the previous
  // message) — the visual paragraph break between conversations.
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
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  bubbleSent: {
    backgroundColor: COLORS.primary,
    borderBottomRightRadius: 4,
  },
  bubbleReceived: {
    backgroundColor: COLORS.surfaceAlt,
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
    paddingHorizontal: 12,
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
    borderRadius: SIZES.borderRadius,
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
