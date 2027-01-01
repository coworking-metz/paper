export const ROUTE_NAMES = {
  PRINT: 'PRINT',
  SCAN: 'SCAN',
} as const;

export type RouteName = (typeof ROUTE_NAMES)[keyof typeof ROUTE_NAMES];
