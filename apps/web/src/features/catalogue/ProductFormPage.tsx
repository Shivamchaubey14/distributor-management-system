import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  TbArrowLeft as ArrowLeft,
  TbPhotoPlus as ImagePlus,
  TbStar as Star,
  TbTrash as Trash2,
} from 'react-icons/tb';
import { useEffect, useRef } from 'react';
import { FormProvider, useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { isApiError } from '@dms/api-client';
import { productInputSchema, type Product, type ProductInput } from '@dms/contracts';
import { localized } from '@dms/i18n';
import {
  BilingualNameFields,
  FormSection,
  NumberField,
  SelectField,
  SwitchField,
  TextAreaField,
  TextField,
  toId,
} from '@/components/common/form-fields';
import { ErrorState, PageHeader } from '@/components/common/states';
import { Button } from '@/components/ui/button';
import { Card, Separator, Skeleton } from '@/components/ui/primitives';
import { catalogueAdmin, masters } from '@/lib/api';
import { handleFormError, showApiError } from '@/lib/form-errors';
import { useLanguage } from '@/lib/i18n';
import { usePermission } from '@/stores/auth';

const MAX_IMAGES = 5;

const EMPTY: ProductInput = {
  sku: '',
  categoryId: 0,
  nameEn: '',
  nameHi: null,
  descriptionEn: null,
  descriptionHi: null,
  packSize: '',
  uomId: 0,
  packType: '',
  hsnCode: null,
  crateTypeId: null,
  unitsPerCrate: null,
  litresPerCrate: null,
  minOrderQty: 1,
  orderMultiple: 1,
  sortOrder: 0,
  isActive: true,
  isAvailable: true,
  unavailableReasonEn: null,
  unavailableReasonHi: null,
};

function toValues(p: Product): ProductInput {
  return {
    sku: p.sku,
    categoryId: p.categoryId,
    nameEn: p.nameEn,
    nameHi: p.nameHi,
    descriptionEn: p.descriptionEn,
    descriptionHi: p.descriptionHi,
    packSize: p.packSize,
    uomId: p.uomId,
    packType: p.packType,
    hsnCode: p.hsnCode,
    crateTypeId: p.crateTypeId,
    unitsPerCrate: p.unitsPerCrate,
    litresPerCrate: p.litresPerCrate,
    minOrderQty: p.minOrderQty,
    orderMultiple: p.orderMultiple,
    sortOrder: p.sortOrder,
    isActive: p.isActive,
    isAvailable: p.isAvailable,
    unavailableReasonEn: p.unavailableReasonEn,
    unavailableReasonHi: p.unavailableReasonHi,
  };
}

/** Create (`/admin/products/new`) or edit (`/admin/products/:id`) a product (FR-ADM-03). */
export function ProductFormPage() {
  const { id } = useParams();
  const isNew = id === 'new';
  const productId = isNew ? null : Number(id);
  const { t } = useTranslation(['catalogue', 'common']);
  const lang = useLanguage();
  const product = useQuery({
    queryKey: ['products', 'detail', productId],
    queryFn: ({ signal }) => catalogueAdmin.product(productId!, signal),
    enabled: productId !== null,
  });

  if (!isNew && product.isPending) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }
  if (!isNew && (product.isError || !product.data)) {
    return <ErrorState onRetry={() => void product.refetch()} />;
  }
  const loaded = product.data ?? null;
  return (
    <div className="flex flex-col gap-6">
      <div>
        <Button asChild variant="link" size="sm">
          <Link to="/admin/products">
            <ArrowLeft aria-hidden />
            {t('products.backToList')}
          </Link>
        </Button>
      </div>
      <PageHeader
        title={
          loaded
            ? `${localized(loaded.nameEn, loaded.nameHi, lang)} · ${loaded.sku}`
            : t('products.add')
        }
        description={t('products.formHint')}
      />
      <ProductForm key={loaded?.id ?? 'new'} product={loaded} />
    </div>
  );
}

function ProductForm({ product }: { product: Product | null }) {
  const { t } = useTranslation(['catalogue', 'masters', 'common', 'errors']);
  const lang = useLanguage();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const canManage = usePermission('products.manage');

  const categories = useQuery({
    queryKey: ['masters', 'categories'],
    queryFn: ({ signal }) => masters.categories.list(signal),
  });
  const uom = useQuery({
    queryKey: ['masters', 'uom'],
    queryFn: ({ signal }) => masters.uom.list(signal),
  });
  const crateTypes = useQuery({
    queryKey: ['masters', 'crateTypes'],
    queryFn: ({ signal }) => masters.crateTypes.list(signal),
  });

  const form = useForm<ProductInput>({
    resolver: zodResolver(productInputSchema),
    defaultValues: product ? toValues(product) : EMPTY,
  });
  const isAvailable = useWatch({ control: form.control, name: 'isAvailable' });
  const crateTypeId = useWatch({ control: form.control, name: 'crateTypeId' });

  // Suggest units per crate from the crate's capacity when it is still empty.
  useEffect(() => {
    if (crateTypeId == null) return;
    const capacity = crateTypes.data?.find((c) => c.id === crateTypeId)?.capacityUnits;
    if (capacity && form.getValues('unitsPerCrate') == null) {
      form.setValue('unitsPerCrate', capacity, { shouldDirty: true });
    }
  }, [crateTypeId, crateTypes.data, form]);

  const save = useMutation({
    mutationFn: (values: ProductInput) =>
      product
        ? catalogueAdmin.updateProduct(product.id, values, product.version)
        : catalogueAdmin.createProduct(values),
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({ queryKey: ['products'] });
      toast.success(
        t('products.toast.saved', { name: localized(saved.nameEn, saved.nameHi, lang) }),
      );
      if (!product) navigate(`/admin/products/${saved.id}`, { replace: true });
      else queryClient.setQueryData(['products', 'detail', saved.id], saved);
    },
    onError: (error) => {
      if (isApiError(error, 'VERSION_CONFLICT')) {
        toast.error(t('errors:VERSION_CONFLICT'), {
          action: {
            label: t('products.reload'),
            onClick: () =>
              void queryClient.invalidateQueries({ queryKey: ['products', 'detail', product?.id] }),
          },
        });
        return;
      }
      handleFormError(form, error, Object.keys(EMPTY));
    },
  });

  const activeOption = <T extends { id: number; isActive: boolean }>(
    rows: T[] | undefined,
    current: number | null | undefined,
    label: (r: T) => string,
  ) =>
    (rows ?? [])
      .filter((r) => r.isActive || r.id === current)
      .map((r) => ({ value: String(r.id), label: label(r) }));

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
      <Card className="p-4 sm:p-6">
        <FormProvider {...form}>
          <form
            noValidate
            className="flex flex-col gap-8"
            onSubmit={form.handleSubmit((v) => save.mutate(v))}
          >
            <fieldset disabled={!canManage} className="flex flex-col gap-8">
              <FormSection title={t('products.sections.basics')}>
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextField<ProductInput>
                    name="sku"
                    label={t('products.fields.sku')}
                    helper={t('masters:fields.codeHelper')}
                    autoCapitalize="characters"
                    required
                  />
                  <SelectField<ProductInput>
                    name="categoryId"
                    label={t('products.columns.category')}
                    required
                    options={activeOption(categories.data, product?.categoryId, (c) =>
                      localized(c.nameEn, c.nameHi, lang),
                    )}
                    toValue={(v) => toId(v) ?? 0}
                  />
                </div>
                <BilingualNameFields<ProductInput> />
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextAreaField<ProductInput>
                    name="descriptionEn"
                    label={t('products.fields.descriptionEn')}
                  />
                  <TextAreaField<ProductInput>
                    name="descriptionHi"
                    label={t('products.fields.descriptionHi')}
                  />
                </div>
              </FormSection>

              <Separator />
              <FormSection
                title={t('products.sections.pack')}
                description={t('products.sections.packHint')}
              >
                <div className="grid gap-4 sm:grid-cols-4">
                  <TextField<ProductInput>
                    name="packSize"
                    label={t('products.fields.packSize')}
                    inputMode="decimal"
                    required
                  />
                  <SelectField<ProductInput>
                    name="uomId"
                    label={t('products.fields.uom')}
                    required
                    options={activeOption(uom.data, product?.uomId, (u) => u.code)}
                    toValue={(v) => toId(v) ?? 0}
                  />
                  <TextField<ProductInput>
                    name="packType"
                    label={t('products.fields.packType')}
                    placeholder={t('products.fields.packTypeExample')}
                    required
                  />
                  <TextField<ProductInput>
                    name="hsnCode"
                    label={t('products.fields.hsn')}
                    inputMode="numeric"
                    optional
                  />
                </div>
              </FormSection>

              <Separator />
              <FormSection
                title={t('products.sections.ordering')}
                description={t('products.sections.orderingHint')}
              >
                <div className="grid gap-4 sm:grid-cols-3">
                  <NumberField<ProductInput>
                    name="minOrderQty"
                    label={t('products.fields.minOrderQty')}
                    min={1}
                    required
                  />
                  <NumberField<ProductInput>
                    name="orderMultiple"
                    label={t('products.fields.orderMultiple')}
                    helper={t('products.fields.orderMultipleHelper')}
                    min={1}
                    required
                  />
                  <NumberField<ProductInput>
                    name="sortOrder"
                    label={t('masters:fields.sortOrder')}
                    helper={t('masters:fields.sortOrderHelper')}
                    min={0}
                  />
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <SelectField<ProductInput>
                    name="crateTypeId"
                    label={t('products.fields.crateType')}
                    options={[
                      { value: 'none', label: t('products.fields.noCrate') },
                      ...activeOption(crateTypes.data, product?.crateTypeId, (c) =>
                        localized(c.nameEn, c.nameHi, lang),
                      ),
                    ]}
                    placeholder={t('products.fields.noCrate')}
                    toValue={toId}
                  />
                  <NumberField<ProductInput>
                    name="unitsPerCrate"
                    label={t('products.fields.unitsPerCrate')}
                    helper={t('products.fields.unitsPerCrateHelper')}
                    optional
                    min={1}
                  />
                  <NumberField<ProductInput>
                    name="litresPerCrate"
                    label={t('products.fields.litresPerCrate')}
                    helper={t('products.fields.litresPerCrateHelper')}
                    optional
                    min={0}
                    step={0.01}
                  />
                </div>
              </FormSection>

              <Separator />
              <FormSection title={t('products.sections.availability')}>
                <div className="grid gap-3 sm:grid-cols-2">
                  <SwitchField<ProductInput>
                    name="isActive"
                    label={t('products.fields.isActive')}
                    helper={t('products.fields.isActiveHelper')}
                  />
                  <SwitchField<ProductInput>
                    name="isAvailable"
                    label={t('products.fields.isAvailable')}
                    helper={t('products.fields.isAvailableHelper')}
                  />
                </div>
                {!isAvailable ? (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <TextField<ProductInput>
                      name="unavailableReasonEn"
                      label={t('products.fields.reasonEn')}
                      placeholder={t('products.unavailableDialog.example')}
                      optional
                    />
                    <TextField<ProductInput>
                      name="unavailableReasonHi"
                      label={t('products.fields.reasonHi')}
                      lang="hi"
                      optional
                    />
                  </div>
                ) : null}
              </FormSection>
            </fieldset>

            {canManage ? (
              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <Button asChild variant="outline">
                  <Link to="/admin/products">{t('common:actions.cancel')}</Link>
                </Button>
                <Button type="submit" loading={save.isPending}>
                  {product ? t('common:actions.save') : t('products.create')}
                </Button>
              </div>
            ) : null}
          </form>
        </FormProvider>
      </Card>

      <ProductImages product={product} canManage={canManage} />
    </div>
  );
}

function ProductImages({ product, canManage }: { product: Product | null; canManage: boolean }) {
  const { t } = useTranslation(['catalogue', 'common']);
  const queryClient = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: ['products', 'detail', product?.id] });

  const upload = useMutation({
    mutationFn: async (files: File[]) => {
      for (const file of files) await catalogueAdmin.uploadProductImage(product!.id, file);
    },
    onSuccess: () => {
      toast.success(t('products.images.uploaded'));
      refresh();
    },
    onError: (e) => {
      showApiError(e);
      refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (imageId: number) => catalogueAdmin.deleteProductImage(product!.id, imageId),
    onSuccess: refresh,
    onError: showApiError,
  });
  const primary = useMutation({
    mutationFn: (imageId: number) => catalogueAdmin.setPrimaryImage(product!.id, imageId),
    onSuccess: refresh,
    onError: showApiError,
  });

  const images = product?.images ?? [];
  const room = MAX_IMAGES - images.length;

  return (
    <Card className="flex h-fit flex-col gap-4 p-4 sm:p-6">
      <div>
        <h2 className="text-subheading text-text">{t('products.images.title')}</h2>
        <p className="text-sm text-text-muted">
          {product
            ? t('products.images.hint', { max: MAX_IMAGES })
            : t('products.images.saveFirst')}
        </p>
      </div>
      {images.length > 0 ? (
        <ul className="grid grid-cols-2 gap-3">
          {images.map((image, i) => (
            <li key={image.id} className="flex flex-col gap-2">
              <div className="relative">
                <img
                  src={image.mediumUrl}
                  alt={t('products.images.alt', { n: i + 1 })}
                  className="aspect-square w-full rounded-md border border-border bg-surface object-cover"
                />
                {image.isPrimary ? (
                  <span className="absolute left-2 top-2 rounded-full bg-primary px-2 py-0.5 text-caption text-text-on-primary">
                    {t('products.images.primary')}
                  </span>
                ) : null}
              </div>
              {canManage ? (
                <div className="flex justify-between gap-1">
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    disabled={image.isPrimary || primary.isPending}
                    aria-label={t('products.images.makePrimary', { n: i + 1 })}
                    onClick={() => primary.mutate(image.id)}
                  >
                    <Star />
                  </Button>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    disabled={remove.isPending}
                    aria-label={t('products.images.remove', { n: i + 1 })}
                    onClick={() => remove.mutate(image.id)}
                  >
                    <Trash2 />
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {product && canManage ? (
        <>
          <input
            ref={input}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            hidden
            data-testid="product-image-input"
            onChange={(e) => {
              const files = [...(e.target.files ?? [])].slice(0, room);
              e.target.value = '';
              if (files.length) upload.mutate(files);
            }}
          />
          <Button
            type="button"
            variant="secondary"
            disabled={room <= 0}
            loading={upload.isPending}
            onClick={() => input.current?.click()}
          >
            <ImagePlus aria-hidden />
            {room > 0 ? t('products.images.add') : t('products.images.full', { max: MAX_IMAGES })}
          </Button>
        </>
      ) : null}
    </Card>
  );
}
