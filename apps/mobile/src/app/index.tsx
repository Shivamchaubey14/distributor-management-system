import { Redirect, type Href } from 'expo-router';
import { useSession } from '@/stores/session';

/** Launch: language on first run, then sign-in, then the app (ARCHITECTURE.md §8). */
export default function Index() {
  const language = useSession((s) => s.language);
  const session = useSession((s) => s.session);
  if (!language) return <Redirect href="/language" />;
  if (!session) return <Redirect href="/welcome" />;
  if (session.applicant) return <Redirect href={'/application' as Href} />;
  return <Redirect href={session.kind === 'staff' ? ('/dashboard' as Href) : '/home'} />;
}
