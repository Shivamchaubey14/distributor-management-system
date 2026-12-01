import * as DocumentPicker from 'expo-document-picker';
import type { Href } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import { addDays, businessDateOf } from '@dms/domain';
import { formatBusinessDate, formatMoney } from '@dms/i18n';
import { translateValidation } from '@dms/i18n';
import { apiErrorText, LIVE } from '@/lib/api';
import { Badge } from '@/components/badges';
import { GroupedList } from '@/components/home/list';
import { Reveal } from '@/components/motion';
import { ScreenHeader } from '@/components/screen-header';
import { EmptyState } from '@/components/staff/admin';
import { Chip, SectionTitle } from '@/components/staff/parts';
import { toast } from '@/components/toast';
import { Button, Text } from '@/components/ui';
import { useLang } from '@/lib/i18n';
import { useStaff } from '@/lib/staff/access';
import { shareCsv, toCsv } from '@/lib/staff/exports';
import {
  applyRows,
  headersOf,
  IMPORT_KINDS,
  IMPORT_PERMISSION,
  MAX_IMPORT_BYTES,
  previewCsv,
  readPicked,
  templateOf,
  applyLive,
  previewLive,
  shareTemplateLive,
  XLSX_MIME,
  type LivePreview,
  type ImportKind,
  type ImportRow,
} from '@/lib/staff/imports';
import { colors, radii } from '@/theme';

const TONE = { CREATE: 'success', UPDATE: 'info', SKIP: 'neutral', ERROR: 'danger' } as const;

/**
 * Import from a spreadsheet (DEC-058), as the web's price import and master
 * upload: pick what to import, download the template (today's data), fill it
 * in Excel or Google Sheets and save it as CSV, choose the file, check every
 * row, then apply only the valid ones. Each kind needs the permission that
 * creates it one at a time.
 */
export default function StaffImportsScreen() {
  const { t, i18n } = useTranslation(['mobile', 'common']);
  const lang = useLang();
  const staff = useStaff();
  const kinds = IMPORT_KINDS.filter((k) => staff.can(IMPORT_PERMISSION[k]));
  const [kind, setKind] = useState<ImportKind>(kinds[0] ?? 'prices');
  const [days, setDays] = useState(1);
  const [fileName, setFileName] = useState<string | null>(null);
  const [rows, setRows] = useState<ImportRow[] | null>(null);
  /** With the API: the upload it checked, to apply. */
  const [live, setLive] = useState<LivePreview | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [errorsOnly, setErrorsOnly] = useState(false);
  const today = businessDateOf(new Date());

  const reset = (k: ImportKind) => {
    setKind(k);
    setRows(null);
    setLive(null);
    setFileName(null);
    setProblem(null);
  };
  /** A row error: the phone's own code, or (with the API) a validation or masters/catalogue key. */
  const errorOf = (code: string) =>
    !LIVE
      ? t(`mobile:imports.errors.${code}`)
      : code.startsWith('validation.')
        ? translateValidation(i18n, code)
        : t(code as 'mobile:imports.title');
  const template = async () => {
    try {
      if (LIVE) await shareTemplateLive(kind);
      else await shareCsv(`${kind}-template.csv`, toCsv(headersOf(kind), templateOf(kind)));
    } catch {
      toast(t('mobile:manage.shareFailed'), 'error');
    }
  };
  const choose = async () => {
    setProblem(null);
    const r = await DocumentPicker.getDocumentAsync({
      // The API reads Excel files; the demo reads CSV.
      type: LIVE
        ? [XLSX_MIME]
        : ['text/csv', 'text/comma-separated-values', 'application/vnd.ms-excel', 'text/plain'],
      copyToCacheDirectory: true,
    });
    const a = r.canceled ? null : r.assets[0];
    if (!a) return;
    if (!LIVE && /\.xlsx?$/i.test(a.name)) return setProblem(t('mobile:imports.saveAsCsv'));
    if ((a.size ?? 0) > MAX_IMPORT_BYTES) return setProblem(t('mobile:imports.tooBig'));
    if (LIVE) {
      try {
        const from = new Date(`${addDays(today, days)}T00:00:00+05:30`).toISOString();
        const p = await previewLive(kind, { uri: a.uri, name: a.name }, from);
        setFileName(a.name);
        setLive(p);
        setRows(p.rows);
      } catch (err) {
        setRows(null);
        setLive(null);
        setProblem(apiErrorText(t, err));
      }
      return;
    }
    try {
      const res = previewCsv(kind, await readPicked(a.uri));
      setFileName(a.name);
      if ('error' in res) {
        setRows(null);
        return setProblem(
          res.error === 'HEADERS'
            ? t('mobile:imports.missingColumns', { columns: res.missing?.join(', ') ?? '' })
            : res.error === 'TOO_MANY'
              ? t('mobile:imports.tooMany')
              : t('mobile:imports.empty'),
        );
      }
      setRows(res.rows);
    } catch {
      setProblem(t('mobile:imports.unreadable'));
    }
  };

  const counts = { CREATE: 0, UPDATE: 0, SKIP: 0, ERROR: 0 };
  for (const r of rows ?? []) counts[r.action] += 1;
  const ready = counts.CREATE + counts.UPDATE;
  const shown = (rows ?? []).filter((r) => !errorsOnly || r.action === 'ERROR');

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScreenHeader
        title={t('mobile:imports.title')}
        subtitle={t('mobile:imports.subtitle')}
        fallback={'/staff-more' as Href}
      />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 40 }}>
        {kinds.length === 0 ? (
          <EmptyState icon="lock-closed-outline" title={t('mobile:imports.notAllowed')} />
        ) : (
          <>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {kinds.map((k) => (
                <Chip
                  key={k}
                  label={t(`mobile:imports.kinds.${k}`)}
                  on={kind === k}
                  onPress={() => reset(k)}
                />
              ))}
            </View>
            <Text variant="caption" color={colors.textMuted}>
              {t(`mobile:imports.about.${kind}`)}
            </Text>

            <SectionTitle hint={t('mobile:imports.step1Hint')}>
              {t('mobile:imports.step1')}
            </SectionTitle>
            <Button
              variant="secondary"
              icon="download-outline"
              title={t('mobile:imports.template')}
              onPress={() => void template()}
            />

            {kind === 'prices' ? (
              <>
                <SectionTitle hint={t('mobile:imports.startsHint')}>
                  {t('mobile:imports.starts')}
                </SectionTitle>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: 8 }}
                >
                  {[0, 1, 2, 3, 7, 14].map((n) => (
                    <Chip
                      key={n}
                      label={
                        n === 0
                          ? t('mobile:staff.today')
                          : n === 1
                            ? t('mobile:staff.tomorrow')
                            : formatBusinessDate(addDays(today, n), lang)
                      }
                      on={days === n}
                      onPress={() => {
                        setDays(n);
                        // With the API the start date is checked with the file: choose it again.
                        if (LIVE) {
                          setRows(null);
                          setLive(null);
                          setFileName(null);
                        }
                      }}
                    />
                  ))}
                </ScrollView>
              </>
            ) : null}

            <SectionTitle hint={t('mobile:imports.step2Hint')}>
              {t('mobile:imports.step2')}
            </SectionTitle>
            <Button
              icon="document-attach-outline"
              title={fileName ?? t('mobile:imports.choose')}
              onPress={() => void choose()}
            />
            {problem ? (
              <View
                style={{ padding: 12, borderRadius: radii.md, backgroundColor: colors.dangerSoft }}
              >
                <Text variant="caption" weight="semibold" color={colors.dangerText}>
                  {problem}
                </Text>
              </View>
            ) : null}

            {rows ? (
              <Reveal index={0} style={{ gap: 10 }}>
                <SectionTitle>{t('mobile:imports.check')}</SectionTitle>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {(['CREATE', 'UPDATE', 'SKIP', 'ERROR'] as const).map((a) => (
                    <Badge key={a} tone={TONE[a]}>
                      {t(`mobile:imports.actions.${a}`, { count: counts[a] })}
                    </Badge>
                  ))}
                </View>
                {counts.ERROR ? (
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <Chip
                      label={t('mobile:imports.allRows')}
                      on={!errorsOnly}
                      onPress={() => setErrorsOnly(false)}
                    />
                    <Chip
                      label={t('mobile:imports.errorsOnly')}
                      on={errorsOnly}
                      onPress={() => setErrorsOnly(true)}
                    />
                  </View>
                ) : null}
                <GroupedList>
                  {shown.slice(0, 300).map((r) => (
                    <View key={r.rowNumber} style={{ padding: 12, gap: 4 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <Text variant="caption" color={colors.textMuted}>
                          {t('mobile:imports.row', { n: r.rowNumber })}
                        </Text>
                        <Text weight="bold" numberOfLines={1} style={{ flex: 1 }}>
                          {r.label || r.key}
                        </Text>
                        <Badge tone={TONE[r.action]}>
                          {t(`mobile:imports.actionShort.${r.action}`)}
                        </Badge>
                      </View>
                      {r.change && r.action !== 'ERROR' ? (
                        <Text variant="caption" color={colors.textSecondary}>
                          {r.change.from ? `${formatMoney(r.change.from, lang)} → ` : ''}
                          {formatMoney(r.change.to, lang)}
                        </Text>
                      ) : null}
                      {r.errors.map((e, i) => (
                        <Text key={i} variant="caption" color={colors.dangerText}>
                          {e.column}: {errorOf(e.code)}
                        </Text>
                      ))}
                    </View>
                  ))}
                </GroupedList>
                {counts.ERROR ? (
                  <Text variant="caption" color={colors.orangeText}>
                    {t('mobile:imports.skipWarning', { count: counts.ERROR })}
                  </Text>
                ) : null}
                <Button
                  icon="checkmark"
                  title={t('mobile:imports.apply', { count: ready })}
                  disabled={ready === 0}
                  onPress={async () => {
                    const from = new Date(`${addDays(today, days)}T00:00:00+05:30`).toISOString();
                    let done: number;
                    try {
                      done =
                        LIVE && live
                          ? await applyLive(kind, live, rows)
                          : applyRows(kind, rows, staff.name, from);
                    } catch (err) {
                      return toast(apiErrorText(t, err), 'error');
                    }
                    setLive(null);
                    toast(t('mobile:imports.applied', { count: done }));
                    setRows(null);
                    setFileName(null);
                  }}
                />
              </Reveal>
            ) : null}
          </>
        )}
      </ScrollView>
    </View>
  );
}
