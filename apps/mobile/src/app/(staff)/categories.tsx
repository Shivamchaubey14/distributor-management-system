import { Ionicons } from '@expo/vector-icons';
import type { Href } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import { localized } from '@dms/i18n';
import { Badge } from '@/components/badges';
import { GroupedList } from '@/components/home/list';
import { PressableScale, Reveal } from '@/components/motion';
import { ScreenHeader } from '@/components/screen-header';
import { Sheet } from '@/components/sheet';
import { toast } from '@/components/toast';
import { Button, Field, Text } from '@/components/ui';
import { useCatalogue, useLiveProducts, type CategoryRow } from '@/lib/catalogue-live';
import { useLang } from '@/lib/i18n';
import { useStaff } from '@/lib/staff/access';
import { audit } from '@/lib/staff/platform';
import { colors } from '@/theme';

/**
 * Product groups shown as filter chips in the distributor app (as the web
 * admin's Categories): add, rename, and switch off a group, which hides its
 * products from distributors.
 */
export default function StaffCategoriesScreen() {
  const { t } = useTranslation(['masters', 'mobile', 'common']);
  const lang = useLang();
  const staff = useStaff();
  const categories = useCatalogue((s) => s.categories);
  const products = useLiveProducts();
  const save = useCatalogue((s) => s.saveCategory);
  const setActive = useCatalogue((s) => s.setCategoryActive);
  const [open, setOpen] = useState<CategoryRow | 'new' | null>(null);
  const [code, setCode] = useState('');
  const [nameEn, setNameEn] = useState('');
  const [nameHi, setNameHi] = useState('');
  const [error, setError] = useState<string | null>(null);
  const canManage = staff.can('categories.manage');

  const edit = (c: CategoryRow | 'new') => {
    setOpen(c);
    setCode(c === 'new' ? '' : c.code);
    setNameEn(c === 'new' ? '' : c.nameEn);
    setNameHi(c === 'new' ? '' : c.nameHi);
    setError(null);
  };
  const current = open && open !== 'new' ? categories.find((c) => c.id === open.id) : undefined;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader
        title={t('masters:categories.title')}
        subtitle={t('masters:categories.description')}
        fallback={'/staff-more' as Href}
      />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 }}>
        {canManage ? (
          <Button icon="add" title={t('masters:categories.add')} onPress={() => edit('new')} />
        ) : null}
        <Reveal index={0}>
          <GroupedList>
            {categories.map((c) => (
              <PressableScale
                key={c.id}
                onPress={canManage ? () => edit(c) : undefined}
                accessibilityLabel={c.nameEn}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 }}>
                  <View style={{ flex: 1, gap: 3 }}>
                    <Text weight="bold">{localized(c.nameEn, c.nameHi, lang)}</Text>
                    <Text variant="caption" color={colors.textMuted}>
                      {c.code} ·{' '}
                      {t('mobile:manage.productCount', {
                        count: products.filter((p) => p.categoryId === c.id).length,
                      })}
                    </Text>
                  </View>
                  <Badge tone={c.isActive ? 'success' : 'neutral'}>
                    {c.isActive ? t('mobile:manage.active') : t('mobile:manage.inactive')}
                  </Badge>
                  {canManage ? (
                    <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
                  ) : null}
                </View>
              </PressableScale>
            ))}
          </GroupedList>
        </Reveal>
      </ScrollView>

      <Sheet
        visible={open !== null}
        onClose={() => setOpen(null)}
        title={
          open === 'new'
            ? t('masters:categories.add')
            : t('masters:form.editTitle', { name: current?.nameEn ?? '' })
        }
        subtitle={t('masters:form.requiredHint')}
      >
        <Field
          label={t('masters:fields.code')}
          helper={t('masters:fields.codeHelper')}
          required
          autoCapitalize="characters"
          value={code}
          onChangeText={setCode}
          maxLength={20}
        />
        <Field
          label={t('masters:fields.nameEn')}
          required
          value={nameEn}
          onChangeText={setNameEn}
          maxLength={80}
        />
        <Field
          label={t('masters:fields.nameHi')}
          helper={t('masters:fields.nameHiHelper')}
          value={nameHi}
          onChangeText={setNameHi}
          maxLength={80}
          error={error}
        />
        <Button
          icon="checkmark"
          title={t('common:actions.save')}
          onPress={async () => {
            const res = await save({ id: current?.id, code, nameEn, nameHi });
            if (typeof res === 'string')
              return setError(
                res === 'CODE_TAKEN' || res === 'DUPLICATE'
                  ? t('mobile:manage.codeTaken')
                  : res === 'NAME'
                    ? t('mobile:manage.fillRequired')
                    : t(`errors:${res}`),
              );
            audit({
              actor: staff.name,
              action: current ? 'categories.update' : 'categories.create',
              entityType: 'category',
              entityId: res.code,
              before: null,
              after: { nameEn: res.nameEn },
            });
            toast(t('masters:toast.saved', { name: res.nameEn }));
            setOpen(null);
          }}
        />
        {current ? (
          <Button
            variant={current.isActive ? 'danger' : 'secondary'}
            title={
              current.isActive ? t('masters:actions.deactivate') : t('masters:actions.activate')
            }
            onPress={() => {
              setActive(current.id, !current.isActive);
              audit({
                actor: staff.name,
                action: 'categories.status',
                entityType: 'category',
                entityId: current.code,
                before: { isActive: current.isActive },
                after: { isActive: !current.isActive },
              });
              toast(
                current.isActive
                  ? t('masters:toast.deactivated', { name: current.nameEn })
                  : t('masters:toast.activated', { name: current.nameEn }),
              );
              setOpen(null);
            }}
          />
        ) : null}
        <Button variant="ghost" title={t('common:actions.cancel')} onPress={() => setOpen(null)} />
      </Sheet>
    </View>
  );
}
