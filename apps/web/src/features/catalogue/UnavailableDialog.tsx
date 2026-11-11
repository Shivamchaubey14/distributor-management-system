import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FormProvider, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { z } from 'zod';
import { optionalText, requiredText, type Product } from '@dms/contracts';
import { localized } from '@dms/i18n';
import { TextField } from '@/components/common/form-fields';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/overlays';
import { catalogueAdmin } from '@/lib/api';
import { handleFormError } from '@/lib/form-errors';
import { useLanguage } from '@/lib/i18n';

const schema = z.object({
  unavailableReasonEn: requiredText(150),
  unavailableReasonHi: optionalText(150),
});
type Values = z.input<typeof schema>;

/**
 * Marks a product temporarily unavailable. Distributors see it disabled with
 * this reason (FR-CAT-04, Q-10).
 */
export function UnavailableDialog({
  product,
  onClose,
  onDone,
}: {
  product: Product;
  onClose: () => void;
  onDone?: (product: Product) => void;
}) {
  const { t } = useTranslation(['catalogue', 'common']);
  const lang = useLanguage();
  const queryClient = useQueryClient();
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { unavailableReasonEn: '', unavailableReasonHi: null },
  });
  const save = useMutation({
    mutationFn: (v: Values) =>
      catalogueAdmin.setProductStatus(product.id, { isAvailable: false, ...v }),
    onSuccess: (p) => {
      void queryClient.invalidateQueries({ queryKey: ['products'] });
      toast.success(t('products.toast.updated', { name: localized(p.nameEn, p.nameHi, lang) }));
      onDone?.(p);
      onClose();
    },
    onError: (e) => handleFormError(form, e, ['unavailableReasonEn', 'unavailableReasonHi']),
  });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {t('products.unavailableDialog.title', {
              name: localized(product.nameEn, product.nameHi, lang),
            })}
          </DialogTitle>
          <DialogDescription>{t('products.unavailableDialog.body')}</DialogDescription>
        </DialogHeader>
        <FormProvider {...form}>
          <form
            noValidate
            className="flex flex-col gap-4"
            onSubmit={form.handleSubmit((v) => save.mutate(v))}
          >
            <TextField<Values>
              name="unavailableReasonEn"
              label={t('products.fields.reasonEn')}
              placeholder={t('products.unavailableDialog.example')}
              required
            />
            <TextField<Values>
              name="unavailableReasonHi"
              label={t('products.fields.reasonHi')}
              lang="hi"
              optional
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose}>
                {t('common:actions.cancel')}
              </Button>
              <Button type="submit" loading={save.isPending}>
                {t('products.actions.markUnavailable')}
              </Button>
            </DialogFooter>
          </form>
        </FormProvider>
      </DialogContent>
    </Dialog>
  );
}
