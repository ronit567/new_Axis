import { act, renderHook } from '@testing-library/react-native';
import { useListingForm } from '../listing/useListingForm';

it.each([
  ['1,250', 1250], ['$40', 40], ['12.50', 12.5], ['12,50', 12.5], ['0', 0],
  ['100,000.00', 100000], ['12.555', null], ['12abc', null], ['0,123', null],
  ['1.234,56', null], ['1,25,0', null], ['-1', null], ['100000.01', null], ['.', null],
] as const)('validates the whole price %s', (price, expected) => {
  const { result } = renderHook(() => useListingForm({ price }));
  expect(result.current.priceValid).toBe(expected !== null);
  expect(result.current.parsedPrice).toBe(expected);
});

it('clears the amount on trade and never selects both options', () => {
  const { result } = renderHook(() => useListingForm({ price: '99' }));
  act(() => result.current.handleTrade());
  expect(result.current).toMatchObject({ price: '', parsedPrice: 0, isTrade: true, priceValid: true });
  act(() => result.current.handleFree());
  expect(result.current).toMatchObject({ isFree: true, isTrade: false });
  act(() => result.current.setPrice('4'));
  expect(result.current).toMatchObject({ parsedPrice: 4, isFree: false, isTrade: false });
});
