import { errorMessage } from '../lib/errors';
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
  Alert,
  Animated,
  PanResponder,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Screen from '../components/layout/Screen';
import ScreenHeader from '../components/layout/ScreenHeader';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import * as Crypto from 'expo-crypto';
import { COLORS, SIZES, GRADIENTS, FONTS, SHADOWS } from '../constants/theme';
import { Message, RootStackParamList } from '../types';
import ReportModal from '../components/ReportModal';
import PressableScale from '../components/PressableScale';
import ActivitySpinner from '../components/ActivitySpinner';
import ErrorState from '../components/ErrorState';
import Avatar from '../components/Avatar';
import RemoteImage from '../components/RemoteImage';
import { haptics } from '../lib/haptics';
import { useAuth } from '../context/AuthContext';
import { useMessages, useSendMessage, useMarkConversationRead } from '../hooks/useMessages';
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
  const { data, isPending, isError, error: loadError, refetch } = useMessages(partnerId, listingId);
  // Full profile for the header's tap-through to the partner's SellerProfile
  // page (the route needs a whole SellerProfile, not just the Contact we have).
  const { data: partnerProfile } = useProfile(partnerId);
  const messages = useMemo(() => data ?? [], [data]);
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
  const markRead = useMarkConversationRead();
  const createReport = useCreateReport();
  const blockUser = useBlockUser();
  // Newest unread id we've already requested a receipt for. Re-arms whenever a
  // newer unread message lands (e.g. via realtime while the thread is open),
  // so receipts keep flowing for the whole time the user is looking at the
  // thread — not just on first open.
  const lastMarkedUnreadId = useRef<string | null>(null);

  // Seed the composer from an optional draft (e.g. the listing "Make offer"
  // shortcut) so the buyer lands on the thread with the message ready to send.
  const [inputText, setInputText] = useState(draftMessage ?? '');
  const [reportVisible, setReportVisible] = useState(false);
  const listRef = useRef<FlatList<ChatItem>>(null);
  const failedSend = useRef<{ id: string; text: string } | null>(null);

  // useState only seeds on mount. When this thread is already in the navigation
  // stack and React Navigation just updates params (Chat → View listing → Make
  // offer re-targets the existing screen), re-seed with the new draft so the
  // offer template isn't silently dropped. draftNonce is in the deps so a repeat
  // tap with the *same* draft string still re-fires this.
  useEffect(() => {
    if (draftMessage) setInputText(draftMessage);
  }, [draftMessage, draftNonce]);

  useEffect(() => {
    const unread = messages.filter(m => m.receiverId === user?.id && m.readAt === null);
    if (unread.length === 0) return;
    const newestUnreadId = unread[unread.length - 1].id;
    if (lastMarkedUnreadId.current === newestUnreadId) return;
    lastMarkedUnreadId.current = newestUnreadId;
    markRead.mutate({ partnerId, listingId });
  }, [messages, user?.id, partnerId, listingId, markRead]);

  const handleSend = () => {
    const text = inputText.trim();
    if (!text) return;
    haptics.tap();
    setInputText('');
    // A send that failed on this side may still have reached the database (the
    // response timed out after the insert committed). Re-sending the restored
    // text under the same id lets the repository recognise that and report
    // success, where a fresh id would post the message twice.
    const retried = failedSend.current?.text === text ? failedSend.current : null;
    const id = retried?.id ?? Crypto.randomUUID();
    failedSend.current = null;
    sendMessage.mutate(
      { id, listingId, receiverId: partnerId, body: text },
      {
        onError: (error) => {
          failedSend.current = { id, text };
          // Put the failed message back (unless they've already typed more)
          // so it isn't lost with the rolled-back bubble.
          setInputText(current => (current.length > 0 ? current : text));
          // Surface the server's reason when there is one — the content
          // filter (0032) raises with copy meant to be shown verbatim, and a
          // generic "try again" would send the user into a retry loop.
          Alert.alert(
            'Message not sent',
            errorMessage(error, 'Please try again.'),
          );
        },
      },
    );
    setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 80);
  };

  // Only offered when the thread has a listing we can still show (title
  // present means the row is visible under RLS) — ListingDetail loads by id.
  const canViewListing = listingId !== null && listingTitle != null;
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
            {sent ? (
              <LinearGradient
                colors={GRADIENTS.primary}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={[styles.bubble, styles.bubbleSent]}
              >
                <Text style={[styles.bubbleText, styles.bubbleTextSent]}>{message.body}</Text>
              </LinearGradient>
            ) : (
              <View style={[styles.bubble, styles.bubbleReceived]}>
                <Text style={styles.bubbleText}>{message.body}</Text>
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
    [user?.id, lastReadSentId, revealX, gutterOpacity],
  );

  return (
    <Screen background="surface">
      {/* The header's subject is a person, not a string, so it goes through
          titleContent — same bar geometry, back button and hairline as every
          other pushed screen. */}
      <ScreenHeader
        onBack={() => navigation.goBack()}
        bordered
        titleContent={
          <PressableScale
            style={styles.headerIdentity}
            onPress={() => {
              // partnerProfile is null while loading or when RLS hides the
              // profile (blocked/deleted) — no profile page to open then.
              if (!partnerProfile) return;
              haptics.tap();
              navigation.navigate('SellerProfile', { seller: partnerProfile });
            }}
            scaleTo={0.97}
            accessibilityRole="button"
            accessibilityLabel={`View ${partner.name}'s profile`}
          >
            <Avatar
              url={partner.avatarUrl}
              initials={partner.initials}
              color={partner.avatarColor}
              size={36}
              textStyle={styles.headerAvatarText}
            />
            <View style={styles.headerInfo}>
              <Text style={styles.headerName} numberOfLines={1}>{partner.name}</Text>
            </View>
          </PressableScale>
        }
        trailing={
          <>
            {canViewListing && (
              <PressableScale
                style={styles.viewBtn}
                onPress={handleViewListing}
                scaleTo={0.94}
                accessibilityRole="button"
                accessibilityLabel="View listing"
              >
                <Text style={styles.viewBtnText}>View</Text>
              </PressableScale>
            )}
            <PressableScale
              style={styles.flagBtn}
              onPress={() => setReportVisible(true)}
              hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
              scaleTo={0.9}
              accessibilityLabel="Report or block"
              accessibilityRole="button"
            >
              <Ionicons name="ellipsis-horizontal" size={20} color={COLORS.textMuted} />
            </PressableScale>
          </>
        }
      />

      {/* Listing preview banner */}
      {listingTitle != null && (
        <View style={styles.listingBanner}>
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
            <Text style={styles.listingTitle}>{listingTitle}</Text>
            {/* Chat is handed a bare number, not the Free/Trade flags, and those
                listings are stored at 0 — so only a real price is printed. */}
            {listingPrice != null && (
              <Text style={styles.listingPrice}>
                {formatPrice({ price: listingPrice, isFree: listingIsFree, isTrade: listingIsTrade })}
              </Text>
            )}
          </View>
          {canViewListing && (
            <PressableScale
              style={styles.viewBannerBtn}
              onPress={handleViewListing}
              scaleTo={0.94}
              accessibilityRole="button"
              accessibilityLabel="View listing"
            >
              <Text style={styles.viewBannerBtnText}>View</Text>
            </PressableScale>
          )}
        </View>
      )}

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={0}
      >
        {/* Messages */}
        {isPending ? (
          <ActivitySpinner style={styles.centerFill} />
        ) : isError ? (
          <ErrorState message={errorMessage(loadError, "Couldn't load messages.")} onRetry={() => refetch()} />
        ) : (
          <View style={styles.centerFill} {...panResponder.panHandlers}>
            <FlatList
              ref={listRef}
              data={items}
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
    color: COLORS.white,
    fontSize: 13,
    fontFamily: FONTS.bold,
  },
  headerInfo: {
    flex: 1,
  },
  headerName: {
    fontSize: 15,
    fontFamily: FONTS.bold,
    color: COLORS.text,
  },
  viewBtn: {
    paddingHorizontal: 16,
    paddingVertical: 7,
    borderRadius: SIZES.borderRadiusSm,
    borderCurve: 'continuous',
    borderWidth: 1.5,
    borderColor: COLORS.inputBorder,
  },
  flagBtn: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewBtnText: {
    fontSize: SIZES.sm,
    fontWeight: '600',
    color: COLORS.text,
  },
  listingBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.divider,
    gap: 12,
  },
  listingThumb: {
    width: 44,
    height: 44,
    borderRadius: SIZES.borderRadiusSm,
    borderCurve: 'continuous',
    backgroundColor: COLORS.primarySoft,
  },
  listingInfo: {
    flex: 1,
  },
  listingTitle: {
    fontSize: SIZES.sm,
    fontWeight: '600',
    color: COLORS.text,
  },
  listingPrice: {
    fontSize: SIZES.sm,
    color: COLORS.textMuted,
    marginTop: 2,
    fontVariant: ['tabular-nums'],
  },
  viewBannerBtn: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: SIZES.borderRadiusSm,
    borderCurve: 'continuous',
    borderWidth: 1.5,
    borderColor: COLORS.inputBorder,
  },
  viewBannerBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.text,
  },
  // ActivitySpinner centers its own content; this just fills the list area.
  centerFill: {
    flex: 1,
  },
  messageList: {
    paddingHorizontal: 16,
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
    fontSize: 11,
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
    borderBottomRightRadius: 4,
  },
  bubbleReceived: {
    backgroundColor: COLORS.surfaceAlt,
    borderBottomLeftRadius: 4,
  },
  bubbleText: {
    fontSize: SIZES.base,
    color: COLORS.text,
    lineHeight: 22,
  },
  bubbleTextSent: {
    color: COLORS.white,
  },
  timestamp: {
    fontSize: 11,
    color: COLORS.textMuted,
    marginTop: 4,
    marginHorizontal: 2,
  },
  inputBar: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingHorizontal: 12,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: COLORS.divider,
    gap: 8,
    backgroundColor: COLORS.white,
  },
  textInput: {
    flex: 1,
    borderWidth: 1.5,
    borderColor: COLORS.inputBorder,
    borderRadius: 22,
    borderCurve: 'continuous',
    paddingHorizontal: 14,
    paddingVertical: 8,
    fontSize: SIZES.base,
    color: COLORS.text,
    maxHeight: 120,
    backgroundColor: COLORS.white,
  },
  sendBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: COLORS.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  sendBtnActive: {
    backgroundColor: COLORS.primary,
    ...SHADOWS.brand,
  },
});
