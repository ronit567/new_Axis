import { Animated, View } from 'react-native';
import { listingGridStyles } from './listingGridStyles';
import SkeletonLoader from './SkeletonLoader';

type Props = {
  animatedValue?: Animated.Value;
};

export default function ListingCardSkeleton({ animatedValue }: Props) {
  return (
    <View style={{ flex: 1 }}>
      <View style={listingGridStyles.photo}>
        <SkeletonLoader height="100%" borderRadius={14} animatedValue={animatedValue} />
      </View>
      <View style={{ marginTop: 10, height: 22, justifyContent: 'center' }}>
        <SkeletonLoader width={48} height={16} borderRadius={5} animatedValue={animatedValue} />
      </View>
      <View style={{ height: 20, justifyContent: 'center' }}>
        <SkeletonLoader width="90%" height={13} borderRadius={5} animatedValue={animatedValue} />
      </View>
    </View>
  );
}
