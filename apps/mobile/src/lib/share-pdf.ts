/**
 * A PDF made on the phone, shared through the share sheet (save to Files,
 * WhatsApp, email). The print engine saves its file where the share sheet is
 * not allowed to read it ("Not allowed to read file under given URL", seen in
 * Expo Go on Android), so the PDF comes back as base64 and is written into the
 * app's cache under its own name (as the Excel exports are), then shared.
 * In the web preview the print dialog opens instead ("Save as PDF").
 */
import { File, Paths } from 'expo-file-system';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';
import { base64Bytes } from './base64';

/** Make an A4 PDF from the page and open the share sheet. `name` without ".pdf". */
export async function sharePdf(html: string, name: string): Promise<void> {
  if (Platform.OS === 'web') {
    await Print.printAsync({ html });
    return;
  }
  const { base64 } = await Print.printToFileAsync({ html, width: 595, height: 842, base64: true });
  if (!base64) throw new Error('The PDF came back empty');
  const file = new File(Paths.cache, `${name}.pdf`);
  file.create({ overwrite: true });
  file.write(base64Bytes(base64));
  await Sharing.shareAsync(file.uri, {
    mimeType: 'application/pdf',
    dialogTitle: name,
    UTI: 'com.adobe.pdf',
  });
}
