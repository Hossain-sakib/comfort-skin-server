export const roles = ['customer', 'admin', 'inventory', 'orders', 'finance', 'marketing'] as const;
export type Role = typeof roles[number];

export interface User {
  id: number;
  name: string;
  email: string | null;
  phone?: string | null;
  contactVerified?: boolean;
  photoVersion?: string | null;
  role: Role;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: User;
  }
}
