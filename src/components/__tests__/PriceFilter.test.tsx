import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import PriceFilter, { PRICE_ANY } from '../PriceFilter';

const onChange = jest.fn();
function Filter({ initial = PRICE_ANY }) {
  const [value, setValue] = useState(initial);
  return <PriceFilter value={value} onChange={next => { onChange(next); setValue(next); }} />;
}
const slider = () => screen.getByLabelText('Maximum price');
// The track starts 24 points in and is 518 wide, so the handle travels 490:
// one point per dollar.
const at = (x: number) => ({ nativeEvent: { locationX: x, pageX: x + 24 } });

function open(initial?: number) {
  render(<Filter initial={initial} />);
  fireEvent(slider(), 'layout', { nativeEvent: { layout: { width: 518 } } });
}

beforeEach(() => jest.clearAllMocks());

it('follows a drag and applies the price once, on release', () => {
  open();
  expect(screen.getByText('Any price')).toBeOnTheScreen();
  fireEvent(slider(), 'responderGrant', at(504));
  fireEvent(slider(), 'responderMove', at(304));
  fireEvent(slider(), 'responderMove', at(204));
  expect(screen.getByText('Up to $200')).toBeOnTheScreen();
  expect(onChange).not.toHaveBeenCalled();
  fireEvent(slider(), 'responderRelease', at(204));
  expect(onChange.mock.calls).toEqual([[200]]);
});

it('applies where the finger lifted, even past the last move it saw', () => {
  open(200);
  fireEvent(slider(), 'responderGrant', at(204));
  fireEvent(slider(), 'responderMove', at(494));
  fireEvent(slider(), 'responderRelease', at(510));
  expect(onChange.mock.calls).toEqual([[PRICE_ANY]]);
});

it('does not move when the handle is held off-centre, but jumps to a tap on the line', () => {
  open(200);
  fireEvent(slider(), 'responderGrant', at(204 + 13));
  expect(screen.getByText('Up to $200')).toBeOnTheScreen();
  fireEvent(slider(), 'responderTerminate');
  fireEvent(slider(), 'responderGrant', at(404));
  expect(screen.getByText('Up to $400')).toBeOnTheScreen();
});

it('stays between its ends, and drops a drag that is interrupted', () => {
  open(200);
  fireEvent(slider(), 'responderGrant', at(204));
  fireEvent(slider(), 'responderMove', at(-300));
  expect(screen.getByText('Up to $10')).toBeOnTheScreen();
  fireEvent(slider(), 'responderMove', at(900));
  expect(screen.getByText('Any price')).toBeOnTheScreen();
  fireEvent(slider(), 'responderTerminate');
  expect(screen.getByText('Up to $200')).toBeOnTheScreen();
  expect(onChange).not.toHaveBeenCalled();
});
