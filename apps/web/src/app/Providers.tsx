import { QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { Toaster } from 'sonner';
import { TooltipProvider } from '@/components/ui/primitives';
import { queryClient } from '@/lib/api';
import { i18n } from '@/lib/i18n';

export function Providers({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <I18nextProvider i18n={i18n}>
        <TooltipProvider delayDuration={300}>
          {children}
          {/*
            Pop-up messages, Saffron style: bottom right (above the phone tab bar),
            a white rounded card with a soft border and shadow, Quicksand text and a
            round tinted icon chip per kind instead of a coloured background.
          */}
          <Toaster
            position="bottom-right"
            offset={24}
            mobileOffset={{ bottom: 84, left: 12, right: 12 }}
            closeButton
            toastOptions={{
              classNames: {
                toast:
                  'font-quicksand !items-start !gap-3 !rounded-xl !border !border-border !bg-surface !p-4 !text-text !shadow-lg',
                title: 'font-quicksand !text-sm !font-bold !text-text',
                description: 'font-quicksand !text-text-secondary',
                icon: '!mt-0 !flex !size-7 !shrink-0 !items-center !justify-center !rounded-full [&>svg]:!size-4',
                success: '[&_[data-icon]]:bg-success-soft [&_[data-icon]]:text-success-text',
                error: '[&_[data-icon]]:bg-danger-soft [&_[data-icon]]:text-danger-text',
                warning: '[&_[data-icon]]:bg-warning-soft [&_[data-icon]]:text-warning-text',
                info: '[&_[data-icon]]:bg-info-soft [&_[data-icon]]:text-info-text',
                closeButton:
                  '!border-border !bg-surface !text-text-muted hover:!bg-surface-hover hover:!text-text',
              },
            }}
          />
        </TooltipProvider>
      </I18nextProvider>
    </QueryClientProvider>
  );
}
