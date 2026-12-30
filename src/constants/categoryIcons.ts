import type { ComponentProps } from 'react';
import type { Ionicons } from '@expo/vector-icons';

export const CATEGORY_ICONS = {
  All: 'grid-outline',
  Textbooks: 'book-outline',
  Furniture: 'bed-outline',
  Electronics: 'laptop-outline',
  Tickets: 'ticket-outline',
  Clothing: 'shirt-outline',
  Sports: 'basketball-outline',
  Other: 'cube-outline',
} as const satisfies Record<string, ComponentProps<typeof Ionicons>['name']>;
