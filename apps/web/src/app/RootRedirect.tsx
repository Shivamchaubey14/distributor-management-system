import { Navigate } from 'react-router';
import { homePath, useAuth } from '@/stores/auth';
import { FullPageSpinner } from './guards';

export function RootRedirect() {
  const { status, principal } = useAuth();
  if (status === 'loading') return <FullPageSpinner />;
  return <Navigate to={homePath(principal)} replace />;
}
