import type { ReactNode } from 'react';
import { act, renderHook } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { NotificationEventHandlers } from '../../repositories/NotificationRepository';
import { queryKeys } from '../queryKeys';
import { useNotificationsRealtime } from '../useNotifications';

let mockHandlers: NotificationEventHandlers;
jest.mock('../../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'buyer' } }) }));
jest.mock('../../repositories/NotificationRepository', () => ({
  NotificationRepository: {
    subscribe: (_id: string, handlers: NotificationEventHandlers) => {
      mockHandlers = handlers;
      return () => {};
    },
  },
}));

it('refreshes an unread listing edit when the seller also changes the price', () => {
  jest.useFakeTimers();
  const client = new QueryClient();
  const key = queryKeys.notifications('buyer');
  client.setQueryData(key, [{ id: 'notice', type: 'listing_edited', read: false, message: 'Sam changed the title' }]);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const hook = renderHook(() => useNotificationsRealtime(), { wrapper });
  try {
    act(() => {
      mockHandlers.onUpdate({
        id: 'notice', user_id: 'buyer', actor_id: 'seller', listing_id: 'desk',
        type: 'listing_edited', changes: ['title', 'price'], read: false, read_at: null,
        created_at: '2026-01-01T00:00:00Z',
      });
      jest.advanceTimersByTime(3500);
    });
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  } finally {
    hook.unmount();
    client.clear();
    jest.useRealTimers();
  }
});
