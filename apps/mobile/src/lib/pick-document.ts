/**
 * Picking a document on the phone (FR-PRF-04): a photo from the camera or
 * the gallery, or a PDF; PDF, JPEG or PNG up to 5 MB. Used by registration;
 * the profile's document sheet has the same steps.
 */
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { DOC_MAX_BYTES, DOC_TYPES, type DocFile } from './demo-profile';

export type PickSource = 'camera' | 'gallery' | 'pdf';
export type PickResult =
  { file: DocFile } | { problem: 'BAD_TYPE' | 'TOO_BIG' | 'CAMERA_DENIED'; size?: number } | null;

function check(f: DocFile): PickResult {
  // Some pickers report JPG as image/jpg.
  const mimeType = f.mimeType === 'image/jpg' ? 'image/jpeg' : f.mimeType;
  if (!DOC_TYPES.includes(mimeType)) return { problem: 'BAD_TYPE' };
  if (f.size > DOC_MAX_BYTES) return { problem: 'TOO_BIG', size: f.size };
  return { file: { ...f, mimeType } };
}

const fromImage = (r: ImagePicker.ImagePickerResult): PickResult => {
  const a = r.canceled ? null : r.assets[0];
  return a
    ? check({
        name: a.fileName ?? `photo-${Date.now()}.jpg`,
        mimeType: a.mimeType ?? 'image/jpeg',
        size: a.fileSize ?? 0,
        uri: a.uri,
      })
    : null;
};

/** Pick one file; null when the person backs out. */
export async function pickDocument(source: PickSource): Promise<PickResult> {
  if (source === 'camera') {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) return { problem: 'CAMERA_DENIED' };
    return fromImage(await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.7 }));
  }
  if (source === 'gallery')
    return fromImage(
      await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 }),
    );
  const r = await DocumentPicker.getDocumentAsync({ type: DOC_TYPES, copyToCacheDirectory: true });
  const a = r.canceled ? null : r.assets[0];
  return a
    ? check({
        name: a.name,
        mimeType: a.mimeType ?? 'application/pdf',
        size: a.size ?? 0,
        uri: a.uri,
      })
    : null;
}

/** React Native's form-data file, as fetch sends it. */
export const formFile = (f: DocFile) =>
  ({ uri: f.uri, name: f.name, type: f.mimeType }) as unknown as File;
