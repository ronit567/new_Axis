import { Text, Linking } from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import LegalDocument, { legalStyles as styles } from '../components/layout/LegalDocument';
import { SUPPORT_EMAIL } from '../constants/contact';
import { RootStackParamList } from '../types';

type Props = NativeStackScreenProps<RootStackParamList, 'PrivacyPolicy'>;

export default function PrivacyPolicyScreen({ navigation }: Props) {
  return (
    <LegalDocument
      title="Privacy policy"
      lastUpdated="December 30, 2026"
      onBack={() => navigation.goBack()}
    >
      <Text style={styles.intro}>
        Axis is a marketplace built for verified university students. This policy
        explains what information we collect, how we use it, and the choices you
        have. We keep it short because you deserve to actually read it.
      </Text>

      <Text style={styles.sectionTitle}>Information we collect</Text>
      <Text style={styles.paragraph}>
        When you create an account we collect your name and your Western-issued
        @uwo.ca (or @alumni.uwo.ca) email address, which we use to confirm you
        are part of the Western community.
        As you use Axis we also store the listings you post (titles, prices,
        photos, and descriptions), the messages you send, your profile details
        such as your program, year, photo and bio, the items you save, and any
        reports you file, including the reason and note you give.
      </Text>
      <Text style={styles.paragraph}>
        You can browse listings without an account, and we ask guests for no
        personal information.
      </Text>
      <Text style={styles.paragraph}>
        Recent searches are kept on this device and you can clear them in Search.
        If you turn on an alert for a search, Axis stores its terms and filters
        with your account to find new matches. Turning off the alert removes
        that saved search from your account.
      </Text>
      <Text style={styles.paragraph}>
        We do not collect your location, your contacts, or any advertising
        identifier. Axis contains no advertising or analytics SDKs.
      </Text>

      <Text style={styles.sectionTitle}>How we use your information</Text>
      <Text style={styles.paragraph}>
        We use your information to verify your student status, show your listings
        to other buyers, deliver messages, keep the marketplace safe, and improve
        the app. We may send you service notifications about your account, your
        listings, or your conversations, and we email you a confirmation when you
        report something.
      </Text>

      <Text style={styles.sectionTitle}>Notifications</Text>
      <Text style={styles.paragraph}>
        If you allow push notifications, your phone
        gives Axis a push token, an address that lets a notification reach that
        device. We store that token with your account to send new-message
        notifications and, if you turn them on, updates to listings you have
        saved and new matches for searches you save. New matches also appear
        in your in-app Notifications. Push previews leave out names, listings,
        search terms and message text.
        An internal reference lets the app open the relevant screen once you
        are signed in.
      </Text>
      <Text style={styles.paragraph}>
        Notifications travel through Expo's push service and then Apple Push
        Notification service (on iPhone and iPad) or Firebase Cloud Messaging
        (on Android), which process the token and the notification to deliver
        it. You can change message and saved listing notifications and turn off
        individual saved search alerts in Axis Settings. Turn off all Axis
        push notifications in your device settings. Signing out
        or deleting your account disconnects the device, and disconnected device
        records are deleted within 30 days.
      </Text>

      <Text style={styles.sectionTitle}>How we share information</Text>
      <Text style={styles.paragraph}>
        Your active listings, including their photos, title, description, price,
        condition and pickup spot, can be seen by anyone using the app, including
        people browsing without an account. Who posted a listing is not shown to
        them: your name and profile are visible only to signed-in members, who
        join with a Western email address. We do not sell your personal
        information, and we do not use it for advertising or tracking.
      </Text>
      <Text style={styles.paragraph}>
        Four service providers process data on our behalf, and all are contractually
        required to protect it: Supabase hosts our database, file storage, and
        sign-in; Resend delivers our emails, including report alerts to our team and
        the confirmation sent to you when you file a report; and Sentry receives
        technical reports about crashes and failed requests. Expo relays notifications
        you enable to Apple's or Google's delivery service. These services may process
        data outside Canada. Crash reports can include a stack trace, device model
        and recent app activity. We drop console log entries and strip search
        parameters and fragments from recorded links, along with recorded request
        headers and cookies. Failed-request reports contain the operation name,
        error code and app and event details such as the release, platform and time.
        We do not attach your account to these reports. We share data otherwise
        only when required by law or to protect the safety of our community.
      </Text>

      <Text style={styles.sectionTitle}>How we protect it</Text>
      <Text style={styles.paragraph}>
        Photos you attach to a listing are served from a public web address, so
        anyone who has that address can open the image — that is what lets listings
        load quickly for every buyer. Your profile photo is not: it is stored
        privately and shown only to signed-in Axis members, through a link that
        expires.
      </Text>
      <Text style={styles.paragraph}>
        Your sign-in session is encrypted on your device and the key is held in the
        operating system's secure keychain. All traffic between the app and our
        servers is encrypted in transit. Access is enforced row by row in the
        database, so one account cannot read another's private data even if the app
        is modified.
      </Text>

      <Text style={styles.sectionTitle}>Data retention</Text>
      <Text style={styles.paragraph}>
        We keep your account information while your account is active. When you
        delete your account we remove your profile, listings, photos, messages
        and saved items. A few records are kept longer, to keep people safe:
      </Text>
      <Text style={styles.paragraph}>
        <Text style={styles.strong}>Reports.</Text> When someone files a report, we
        save a copy of the reported person's profile and any related listing,
        including their photos, up to 100 recent messages between the two people, and
        both people's names and email addresses. Only our team can see it. We delete it 180 days after the report
        is closed. Until then it is kept even if the listing or account is deleted.
      </Text>
      <Text style={styles.paragraph}>
        <Text style={styles.strong}>Moderation decisions.</Text> We keep a record of
        each decision, such as removing a listing or suspending someone, for two
        years.
      </Text>
      <Text style={styles.paragraph}>
        <Text style={styles.strong}>Suspensions and bans.</Text> We keep a scrambled
        version of the person's email address until the suspension or ban ends, so it
        still applies if they delete their account and sign up again.
      </Text>
      <Text style={styles.paragraph}>
        <Text style={styles.strong}>Deleted accounts.</Text> We keep a scrambled
        version of your email address for 14 days, which stops the same address
        signing up again during that time.
      </Text>
      <Text style={styles.paragraph}>
        Backups can hold deleted information for a short time until they are replaced.
      </Text>

      <Text style={styles.sectionTitle}>Your choices</Text>
      <Text style={styles.paragraph}>
        You can edit or delete your listings at any time, update your profile
        details, and block anyone you no longer want to hear from. You can delete
        your account from the Settings screen, which permanently removes your
        profile, listings, photos, and messages, apart from the records described
        under Data retention.
      </Text>
      <Text style={styles.paragraph}>
        You can ask for a copy of the personal information we hold about you, ask us
        to correct it, or ask us to delete it. Email us and we will help.
      </Text>

      <Text style={styles.sectionTitle}>Age</Text>
      <Text style={styles.paragraph}>
        You must be at least 16 to have an Axis account. We do not knowingly collect
        personal information from anyone under 16. If you believe someone under 16
        has created an account, contact us and we will remove it.
      </Text>

      <Text style={styles.sectionTitle}>Changes to this policy</Text>
      <Text style={styles.paragraph}>
        If we change how we handle your information, we will update this policy and
        revise the date above. We will tell you about significant changes in the app
        or by email.
      </Text>

      <Text style={styles.sectionTitle}>Contact us</Text>
      <Text style={styles.paragraph}>
        Questions about your privacy? Reach our team at{' '}
        <Text
          style={styles.emailLink}
          onPress={() => Linking.openURL(`mailto:${SUPPORT_EMAIL}`)}
          accessibilityRole="link"
        >
          {SUPPORT_EMAIL}
        </Text>{' '}
        and we will get back to you.
      </Text>
      <Text style={styles.paragraph}>
        The current version of this policy is always available at{' '}
        <Text
          style={styles.emailLink}
          onPress={() => Linking.openURL('https://dataaxis.org/privacy')}
          accessibilityRole="link"
        >
          dataaxis.org/privacy
        </Text>
        .
      </Text>
    </LegalDocument>
  );
}
