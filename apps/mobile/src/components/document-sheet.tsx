/**
 * One document (FR-PRF-04): its status, expiry and file, and Replace or
 * Upload by taking a photo (camera), choosing a photo, or choosing a PDF.
 * Only PDF, JPG or PNG up to 5 MB; the file is shown before it is sent, and
 * once sent the document waits for the dairy to check it.
 */
import { Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Image, Linking, View } from 'react-native';
import { formatBusinessDate, localized } from '@dms/i18n';
import { Badge } from '@/components/badges';
import { Sheet } from '@/components/sheet';
import { toast } from '@/components/toast';
import { Button, Text } from '@/components/ui';
import {
  DOC_MAX_BYTES,
  DOC_TYPES,
  useDocuments,
  type DemoDocument,
  type DocFile,
  type Verification,
} from '@/lib/demo-profile';
import { useLang } from '@/lib/i18n';
import { colors, radii } from '@/theme';

export const DOC_TONE: Record<Verification, 'success' | 'info' | 'danger' | 'neutral'> = {
  VERIFIED: 'success',
  PENDING: 'info',
  REJECTED: 'danger',
  EXPIRED: 'neutral',
};

const mb = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
const isImage = (f: DocFile) => f.mimeType.startsWith('image/');

export function DocumentSheet({ doc, onClose }: { doc: DemoDocument | null; onClose: () => void }) {
  const { t } = useTranslation(['mobile', 'parties', 'common']);
  const lang = useLang();
  const replace = useDocuments((s) => s.replace);
  const [picked, setPicked] = useState<DocFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [denied, setDenied] = useState(false);
  useEffect(() => {
    setPicked(null);
    setError(null);
    setDenied(false);
  }, [doc?.id]);
  if (!doc) return null;
  const name = localized(doc.nameEn, doc.nameHi, lang);

  const check = (f: DocFile) => {
    // Some pickers report JPG as image/jpg.
    const mime = f.mimeType === 'image/jpg' ? 'image/jpeg' : f.mimeType;
    if (!DOC_TYPES.includes(mime)) return setError(t('mobile:documents.badType'));
    if (f.size > DOC_MAX_BYTES) return setError(t('mobile:documents.tooBig', { size: mb(f.size) }));
    setError(null);
    setPicked({ ...f, mimeType: mime });
  };

  const fromImage = (r: ImagePicker.ImagePickerResult) => {
    const a = r.canceled ? null : r.assets[0];
    if (!a) return;
    check({
      name: a.fileName ?? `photo-${Date.now()}.jpg`,
      mimeType: a.mimeType ?? 'image/jpeg',
      size: a.fileSize ?? 0,
      uri: a.uri,
    });
  };

  const takePhoto = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      setDenied(true);
      return;
    }
    fromImage(await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.7 }));
  };
  const choosePhoto = async () =>
    fromImage(await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 }));
  const choosePdf = async () => {
    const r = await DocumentPicker.getDocumentAsync({
      type: DOC_TYPES,
      copyToCacheDirectory: true,
    });
    const a = r.canceled ? null : r.assets[0];
    if (a)
      check({
        name: a.name,
        mimeType: a.mimeType ?? 'application/pdf',
        size: a.size ?? 0,
        uri: a.uri,
      });
  };

  return (
    <Sheet visible={!!doc} onClose={onClose} title={name}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Badge tone={DOC_TONE[doc.status]}>{t(`parties:verification.${doc.status}`)}</Badge>
        <Text variant="caption" color={colors.textMuted} style={{ flex: 1 }}>
          {t('mobile:documents.uploaded', { date: formatBusinessDate(doc.uploadedAt, lang) })}
        </Text>
      </View>
      {doc.expiryDate ? (
        <Text color={colors.textSecondary}>
          {t('parties:documents.validUntil')} {formatBusinessDate(doc.expiryDate, lang)}
        </Text>
      ) : null}
      {doc.status === 'PENDING' ? (
        <Note icon="hourglass-outline" text={t('mobile:documents.pending')} />
      ) : null}

      {picked ? (
        <View style={{ gap: 12 }}>
          <Text variant="label" weight="bold">
            {t('mobile:documents.preview')}
          </Text>
          <FileCard file={picked} />
          {doc.expiryDate ? (
            <Note icon="calendar-outline" text={t('mobile:documents.expiryNote')} />
          ) : null}
          <Button
            icon="cloud-upload-outline"
            title={t('mobile:documents.send')}
            onPress={() => {
              replace(doc.id, picked);
              toast(t('mobile:documents.sent', { name }));
              onClose();
            }}
          />
          <Button
            variant="ghost"
            title={t('common:actions.back')}
            onPress={() => setPicked(null)}
          />
        </View>
      ) : (
        <View style={{ gap: 10 }}>
          {doc.file ? <FileCard file={doc.file} /> : null}
          <Text variant="label" weight="bold">
            {doc.file || doc.status !== 'PENDING'
              ? t('mobile:documents.replace')
              : t('mobile:documents.upload')}
          </Text>
          <Text variant="caption" color={colors.textMuted}>
            {t('mobile:documents.rules')}
          </Text>
          <Button
            icon="camera-outline"
            title={t('mobile:documents.takePhoto')}
            onPress={() => void takePhoto()}
          />
          <Button
            variant="secondary"
            icon="images-outline"
            title={t('mobile:documents.choosePhoto')}
            onPress={() => void choosePhoto()}
          />
          <Button
            variant="secondary"
            icon="document-outline"
            title={t('mobile:documents.choosePdf')}
            onPress={() => void choosePdf()}
          />
          {error ? (
            <Text color={colors.dangerText} accessibilityRole="alert">
              {error}
            </Text>
          ) : null}
          {denied ? (
            <View style={{ gap: 6 }}>
              <Text color={colors.dangerText}>{t('mobile:documents.cameraDenied')}</Text>
              <Button
                variant="ghost"
                title={t('mobile:push.openSettings')}
                onPress={() => void Linking.openSettings()}
              />
            </View>
          ) : null}
        </View>
      )}
    </Sheet>
  );
}

function FileCard({ file }: { file: DocFile }) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        padding: 10,
        borderRadius: radii.md,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface,
      }}
    >
      {isImage(file) ? (
        <Image
          source={{ uri: file.uri }}
          style={{ width: 64, height: 64, borderRadius: 8 }}
          resizeMode="cover"
        />
      ) : (
        <View
          style={{
            width: 64,
            height: 64,
            borderRadius: 8,
            backgroundColor: colors.dangerSoft,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Ionicons name="document-text" size={30} color={colors.danger} />
        </View>
      )}
      <View style={{ flex: 1 }}>
        <Text weight="bold" numberOfLines={2}>
          {file.name}
        </Text>
        <Text variant="caption" color={colors.textMuted}>
          {file.mimeType === 'application/pdf'
            ? 'PDF'
            : file.mimeType === 'image/png'
              ? 'PNG'
              : 'JPG'}{' '}
          · {mb(file.size)}
        </Text>
      </View>
    </View>
  );
}

function Note({
  icon,
  text,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  text: string;
}) {
  return (
    <View
      style={{
        flexDirection: 'row',
        gap: 8,
        padding: 10,
        borderRadius: radii.md,
        backgroundColor: colors.infoSoft,
      }}
    >
      <Ionicons name={icon} size={16} color={colors.infoText} />
      <Text variant="caption" weight="semibold" color={colors.infoText} style={{ flex: 1 }}>
        {text}
      </Text>
    </View>
  );
}
