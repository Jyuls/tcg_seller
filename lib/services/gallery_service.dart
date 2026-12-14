import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/foundation.dart';
import 'package:gal/gal.dart';
import 'package:permission_handler/permission_handler.dart';

class GalleryService {
  static Future<void> saveImagesToGallery(List<Uint8List> images) async {
    if (images.isEmpty) return;
    if (kIsWeb) {
      throw UnsupportedError('Guardar directamente en la galerÃ­a no estÃ¡ disponible en web.');
    }

    final hasPermission = await _requestGalleryPermission();

    if (!hasPermission) {
      throw Exception('No se concedió permiso para guardar en galería.');
    }

    for (final image in images) {
      await Gal.putImage(image, album: 'TCG Seller');
    }
  }

  static Future<bool> _requestGalleryPermission() async {
    if (kIsWeb) return false;
    if (Platform.isAndroid) {
      final photosStatus = await Permission.photos.request();

      if (photosStatus.isGranted || photosStatus.isLimited) {
        return true;
      }

      final storageStatus = await Permission.storage.request();
      return storageStatus.isGranted;
    }

    if (Platform.isIOS) {
      final photosStatus = await Permission.photosAddOnly.request();
      return photosStatus.isGranted || photosStatus.isLimited;
    }

    return true;
  }
}
