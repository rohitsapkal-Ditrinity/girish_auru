export const STORAGE_KEYS = {
  VAULT: 'rfm_v2',
  LOCK: 'rfm_lock',
  LAST_OWNER: 'rfm_last',
} as const;

export const CRYPTO_CONFIG = {
  PBKDF2_ITERATIONS: 600_000,
  RECOVERY_ALPHABET: 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789',
  MAX_USERS: 4,
  MIN_PASSWORD_LENGTH: 12,
} as const;

export const SESSION_TIMEOUTS = {
  IDLE_MS: 10 * 60_000,
  HIDDEN_MS: 120_000,
  IDLE_POLL_MS: 15_000,
  MAX_LOCKOUT_MS: 300_000,
} as const;

export const LIMITS = {
  MAX_AMOUNT_PAISE: 1e10,
  MAX_RECEIPT_BYTES: 400_000,
  MAX_NOTES_LEN: 500,
  MAX_TEXT_LEN: 120,
} as const;

export const EXPENSE_CATEGORIES: Record<string, readonly string[]> = {
  Food: [
    'Vegetables',
    'Fruits',
    'Meat',
    'Chicken',
    'Seafood',
    'Dairy',
    'Grocery',
    'Spices',
    'Oil',
    'Bakery',
    'Beverages',
  ],
  Operations: [
    'Rent',
    'Electricity',
    'Water',
    'Gas',
    'Internet',
    'Repairs',
    'Cleaning',
    'Maintenance',
    'Pest control',
  ],
  Staff: ['Salary', 'Wages', 'Staff meals', 'Uniforms', 'Transportation'],
  Marketing: ['Social media', 'Advertising', 'Promotions', 'Printing'],
  Admin: ['Licenses', 'Software', 'Accounting', 'Bank charges', 'Office expenses'],
  Equipment: ['Kitchen equipment', 'Furniture', 'Appliances', 'Renovation'],
  Other: ['Miscellaneous'],
};

export const INCOME_CATEGORIES: readonly string[] = [
  'Restaurant sales',
  'Online orders',
  'Catering',
  'Delivery',
  'Event sales',
  'Other income',
];

export const DEFAULT_TOP_EXPENSE_CATS: readonly string[] = [
  'Vegetables',
  'Grocery',
  'Meat',
  'Chicken',
  'Gas',
  'Salary',
  'Rent',
  'Electricity',
];

export const PAYMENT_METHODS: readonly string[] = [
  'Cash',
  'UPI',
  'Cash+UPI',
  'Card',
  'Bank transfer',
  'Cheque',
  'Other',
];

export const ACCOUNT_TYPES: readonly string[] = [
  'Cash',
  'Petty cash',
  'Bank account',
  'UPI account',
  'Wallet',
  'Credit card',
  'Other',
];

export const METHOD_ACCOUNT_REGEX: Record<string, RegExp> = {
  Cash: /cash/i,
  UPI: /upi|online/i,
  Card: /card/i,
  'Bank transfer': /bank/i,
  Cheque: /cheque|check/i,
  Other: /other|misc/i,
};

export const SYNC = {
  /** How often an unlocked session checks the cloud for the other owner's changes. */
  POLL_MS: 10_000,
} as const;
