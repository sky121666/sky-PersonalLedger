import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart';

const inventoryBarcodeChannelName = 'personal_ledger/barcode';

typedef InventoryImagePickerFn = Future<XFile?> Function(ImageSource source);

final inventoryImagePickerProvider = Provider<InventoryImagePickerFn>(
  (ref) =>
      (source) => ImagePicker().pickImage(source: source),
);

String? normalizeDetectedBarcode(String? raw) {
  if (raw == null) return null;
  final normalized = raw.replaceAll(RegExp(r'[\r\n\t]'), '').trim();
  if (normalized.isEmpty || normalized.length > 64) {
    return null;
  }
  return normalized;
}

Future<({Uint8List bytes, String mimeSubtype})?> pickValidatedInventoryImage(
  InventoryImagePickerFn pickImage,
  ImageSource source,
) async {
  final file = await pickImage(source);
  if (file == null) return null;
  const limit = 4 * 1024 * 1024;
  if (await file.length() > limit) {
    throw const FormatException('图片不能超过 4 MiB');
  }
  final bytes = await file.readAsBytes();
  if (bytes.length > limit) {
    throw const FormatException('图片不能超过 4 MiB');
  }
  bool startsWith(List<int> header) {
    if (bytes.length < header.length) return false;
    for (var i = 0; i < header.length; i++) {
      if (header[i] != bytes[i]) return false;
    }
    return true;
  }

  final mimeSubtype = startsWith(const [0xff, 0xd8, 0xff])
      ? 'jpeg'
      : startsWith(const [137, 80, 78, 71, 13, 10, 26, 10])
      ? 'png'
      : null;
  if (mimeSubtype == null) {
    throw const FormatException('请选择 PNG 或 JPEG 图片');
  }
  return (bytes: bytes, mimeSubtype: mimeSubtype);
}

abstract interface class InventoryBarcodeScanner {
  bool get isSupported;

  Future<String?> decodeImageBytes(Uint8List bytes);
}

class MethodChannelInventoryBarcodeScanner implements InventoryBarcodeScanner {
  const MethodChannelInventoryBarcodeScanner([
    this._channel = const MethodChannel(inventoryBarcodeChannelName),
  ]);

  final MethodChannel _channel;

  @override
  bool get isSupported =>
      !kIsWeb &&
      (defaultTargetPlatform == TargetPlatform.iOS ||
          defaultTargetPlatform == TargetPlatform.android);

  @override
  Future<String?> decodeImageBytes(Uint8List bytes) async {
    if (!isSupported || bytes.isEmpty) {
      return null;
    }
    try {
      final raw = await _channel.invokeMethod<String>('decodeBarcode', {
        'bytes': bytes,
      });
      return normalizeDetectedBarcode(raw);
    } on MissingPluginException {
      return null;
    } on PlatformException catch (error) {
      final message = error.message?.trim() ?? '';
      throw FormatException(message.isEmpty ? '本地条码识别失败' : message);
    }
  }
}

final inventoryBarcodeScannerProvider = Provider<InventoryBarcodeScanner>(
  (ref) => const MethodChannelInventoryBarcodeScanner(),
);
