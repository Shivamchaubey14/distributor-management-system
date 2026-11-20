import {
  TbCompass as Compass,
  TbBarrierBlock as Construction,
  TbShieldX as ShieldX,
} from 'react-icons/tb';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { EmptyState, PageHeader } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/primitives';
import { homePath, useAuth } from '@/stores/auth';
import type { Milestone } from '@/app/navigation';

/**
 * A navigable screen whose content arrives in a later milestone. It says so
 * plainly rather than showing fake data.
 */
export function PlannedPage({ titleKey, milestone }: { titleKey: string; milestone: Milestone }) {
  const { t } = useTranslation(['shell', 'nav']);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t(`nav:${titleKey}`)} />
      <Card>
        <EmptyState
          icon={Construction}
          title={t('planned.title')}
          description={t('planned.body', {
            milestone,
            step: t(`planned.milestones.m${milestone.replace('.', '_')}`),
          })}
        />
      </Card>
    </div>
  );
}

export function NotFoundPage() {
  const { t } = useTranslation('shell');
  const principal = useAuth((s) => s.principal);
  return (
    <div className="flex min-h-[60dvh] items-center justify-center px-4">
      <EmptyState
        icon={Compass}
        title={t('notFound.title')}
        description={t('notFound.body')}
        action={
          <Button asChild>
            <Link to={homePath(principal)}>{t('backHome')}</Link>
          </Button>
        }
      />
    </div>
  );
}

export function ForbiddenPage() {
  const { t } = useTranslation('shell');
  const principal = useAuth((s) => s.principal);
  return (
    <div className="flex min-h-[60dvh] items-center justify-center px-4">
      <EmptyState
        icon={ShieldX}
        title={t('forbidden.title')}
        description={t('forbidden.body')}
        action={
          <Button asChild variant="outline">
            <Link to={homePath(principal)}>{t('backHome')}</Link>
          </Button>
        }
      />
    </div>
  );
}
