export interface AuthUser {
  id: string;
  name: string;
  email: string;
  createdAt: string;
}

export interface AuthResponse {
  success: boolean;
  user: AuthUser;
  authRequired?: boolean;
  error?: string;
}
