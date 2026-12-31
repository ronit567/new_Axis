// EditListingScreen: every field can be edited at any time and is saved in one
// write (0062). Nothing is held back for review, whoever has saved the listing.

import React from 'react';
import { Alert } from 'react-native';
import { render, screen, fireEvent, act } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Listing } from '../../types';

jest.mock('../../hooks/useListingDraft', () => ({ useEditClose: () => () => mockGoBack() }));
jest.mock('../../lib/supabase', () => ({ supabase: {} }));
jest.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me' } }) }));
jest.mock('../../lib/haptics', () => ({
  haptics: { tap: jest.fn(), impact: jest.fn(), success: jest.fn() },
}));

const mockUseListing = jest.fn();
jest.mock('../../hooks/useListings', () => ({ useListing: () => mockUseListing() }));

const mockSave = jest.fn();
jest.mock('../../hooks/useListingEdits', () => ({
  ...jest.requireActual('../../hooks/useListingEdits'),
  useUpdateListing: () => ({ mutateAsync: mockSave }),
}));

import EditListingScreen from '../EditListingScreen';

const PHOTOS = ['https://cdn.test/a.jpg', 'https://cdn.test/b.jpg'];
const listing: Listing = {
  id: 'l1',
  title: 'Calculus txtbook',
  price: 45,
  condition: 'Good',
  category: 'Textbooks',
  seller: null,
  saved: false,
  imageColor: '#E8E0F5',
  imageUrls: PHOTOS,
  thumbUrls: PHOTOS,
  badge: null,
  description: 'Great condition.',
  views: 3,
  postedAgo: '2d ago',
  isEdited: false,
  pickup: 'UCC',
  isFree: false,
  isTrade: false,
  status: 'active',
};

const mockGoBack = jest.fn();
const goBack = mockGoBack;
let alertSpy: jest.SpyInstance;

beforeEach(() => {
  jest.clearAllMocks();
  mockUseListing.mockReturnValue({ data: listing, isLoading: false, isError: false, refetch: jest.fn() });
  mockSave.mockResolvedValue(undefined);
  alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => alertSpy.mockRestore());

function open() {
  render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 47, left: 0, right: 0, bottom: 34 },
      }}
    >
      <EditListingScreen
        navigation={{ goBack } as never}
        route={{ key: 'k', name: 'EditListing', params: { listingId: 'l1' } } as never}
      />
    </SafeAreaProvider>,
  );
}

async function save() {
  await act(async () => {
    fireEvent.press(screen.getByText('Save changes'));
  });
}

it('saves title, category, condition and price together in one write', async () => {
  open();
  fireEvent.changeText(screen.getByDisplayValue('Calculus txtbook'), 'Calculus textbook');
  fireEvent.press(screen.getByLabelText('Condition, Good'));
  fireEvent.press(screen.getByText('Fair'));
  fireEvent.press(screen.getByLabelText('Category, Textbooks'));
  fireEvent.press(screen.getByText('Furniture'));
  fireEvent.changeText(screen.getByDisplayValue('45'), '40');
  await save();

  expect(mockSave).toHaveBeenCalledTimes(1);
  expect(mockSave).toHaveBeenCalledWith({
    listingId: 'l1',
    patch: { title: 'Calculus textbook', condition: 'Fair', category: 'Furniture', price: 40 },
  });
  expect(goBack).toHaveBeenCalled();
  expect(alertSpy).not.toHaveBeenCalled();
});

it('offers adding photos, and saves the set that remains after removing one', async () => {
  open();
  expect(screen.getByLabelText('Add photo')).toBeOnTheScreen();
  fireEvent.press(screen.getByLabelText('Photo 1 of 2, cover'));
  fireEvent.press(screen.getByLabelText('Remove photo 1'));
  await save();

  expect(mockSave).toHaveBeenCalledWith({
    listingId: 'l1',
    previousPhotos: [...PHOTOS, ...PHOTOS],
    patch: { image_urls: [PHOTOS[1]], thumb_urls: [PHOTOS[1]] },
  });
});

it('says nothing about a review', () => {
  open();
  expect(screen.queryByText(/review/i)).toBeNull();
});

it("shows the server's reason when an edit is refused, and stays put", async () => {
  mockSave.mockRejectedValue({ code: '23514', message: 'A price can be between $0 and $100,000.' });
  open();
  fireEvent.changeText(screen.getByDisplayValue('45'), '45,50');
  await save();

  expect(mockSave).toHaveBeenCalledWith({ listingId: 'l1', patch: { price: 45.5 } });
  expect(alertSpy).toHaveBeenCalledWith("Couldn't save changes", 'A price can be between $0 and $100,000.');
  expect(goBack).not.toHaveBeenCalled();
});

it('shows a category that is no longer offered, and only offers the others', async () => {
  mockUseListing.mockReturnValue({
    data: { ...listing, category: 'Tickets' }, isLoading: false, isError: false, refetch: jest.fn(),
  });
  open();
  fireEvent.press(screen.getByLabelText('Category, Tickets'));
  expect(screen.getAllByText('Tickets')).toHaveLength(1);

  fireEvent.press(screen.getByText('Other'));
  await save();
  expect(mockSave).toHaveBeenCalledWith({ listingId: 'l1', patch: { category: 'Other' } });
});

it('writes nothing when nothing changed', async () => {
  open();
  await save();
  expect(mockSave).not.toHaveBeenCalled();
  expect(goBack).toHaveBeenCalled();
});

it('uses the standard edit error for a database failure', async () => {
  mockSave.mockRejectedValue({ code: '55P03', message: 'Could not obtain lock on row' });
  open();
  fireEvent.changeText(screen.getByDisplayValue('45'), '50');
  await save();
  expect(alertSpy).toHaveBeenCalledWith("Couldn't save changes", 'Something went wrong. Please try again.');
  expect(goBack).not.toHaveBeenCalled();
});
