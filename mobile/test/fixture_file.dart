import 'dart:typed_data';

import 'package:cross_file/cross_file.dart';
import 'package:file_picker/file_picker.dart';

final class FixtureFile extends PlatformFile {
  FixtureFile({
    required this.name,
    required this._size,
    String? path,
    Uint8List? bytes,
  }) : uri = bytes == null ? Uri.file(path!) : Uri.dataFromBytes(bytes),
       xFile = bytes == null
           ? XFile(path!)
           : XFile.fromData(bytes, name: name, path: path);
  final int _size;
  @override
  final String name;
  @override
  final Uri uri;
  @override
  final XFile xFile;
  @override
  int lengthSync() => _size;
  @override
  Future<int> length() async => _size;
  @override
  Future<Uint8List> readAsBytes() => xFile.readAsBytes();
  @override
  Stream<Uint8List> readAsByteStream() => xFile.openRead();
}
