/**
 * Mengompres gambar surat keterangan dokter / lampiran izin di sisi browser
 * agar berukuran ringan (< 180 KB) sehingga aman disimpan di Firestore.
 */
export async function compressDoctorNoteImage(
  file: File,
  maxWidth = 1000,
  maxBytes = 180_000
): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('File lampiran harus berupa gambar (JPG, PNG, atau WEBP).');
  }

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Format gambar tidak dapat diproses.'));
    image.src = dataUrl;
  });

  const ratio = img.width > maxWidth ? maxWidth / img.width : 1;
  const targetWidth = Math.max(1, Math.round(img.width * ratio));
  const targetHeight = Math.max(1, Math.round(img.height * ratio));

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Browser tidak mendukung pemrosesan gambar kanvas.');
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetWidth, targetHeight);
  ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

  let quality = 0.8;
  let result = canvas.toDataURL('image/jpeg', quality);
  while (result.length > maxBytes && quality > 0.25) {
    quality -= 0.12;
    result = canvas.toDataURL('image/jpeg', quality);
  }

  if (result.length > 240_000) {
    // Resize ulang lebih kecil bila gambar masih terlalu besar
    const scale = 0.65;
    const smallCanvas = document.createElement('canvas');
    smallCanvas.width = Math.max(1, Math.round(targetWidth * scale));
    smallCanvas.height = Math.max(1, Math.round(targetHeight * scale));
    const smallCtx = smallCanvas.getContext('2d');
    if (smallCtx) {
      smallCtx.fillStyle = '#ffffff';
      smallCtx.fillRect(0, 0, smallCanvas.width, smallCanvas.height);
      smallCtx.drawImage(canvas, 0, 0, smallCanvas.width, smallCanvas.height);
      result = smallCanvas.toDataURL('image/jpeg', 0.6);
    }
  }

  if (result.length > 245_000) {
    throw new Error('Ukuran gambar masih terlalu besar setelah kompresi. Gunakan foto yang lebih kecil.');
  }

  return result;
}
