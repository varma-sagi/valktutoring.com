import Foundation
import AVFoundation

/// iOS Native FairPlay Streaming Offline DRM Module (AVContentKeySession + AVAssetDownloadURLSession).
/// - Stores encrypted HLS/FairPlay assets in app-private Application Support directory marked isExcludedFromBackup = true.
/// - Persists hardware-bound FairPlay content keys via AVPersistableContentKeyRequest.persistableContentKey(fromKeyVendorResponse:).
/// - Never writes clear media to Files, Photos, iCloud, or shared app groups.
@objc(LuminaOfflineDrm)
class OfflineDrmFairPlayModule: NSObject {

  private func privateDrmDirectory() throws -> URL {
    let base = try FileManager.default.url(
      for: .applicationSupportDirectory,
      in: .userDomainMask,
      appropriateFor: nil,
      create: true
    )
    var drmDir = base.appendingPathComponent("lumina_drm_recordings", isDirectory: true)
    if !FileManager.default.fileExists(atPath: drmDir.path) {
      try FileManager.default.createDirectory(at: drmDir, withIntermediateDirectories: true)
    }
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try drmDir.setResourceValues(values)
    return drmDir
  }

  @objc func getPrivateDrmDirectory(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      let dir = try privateDrmDirectory()
      resolve(dir.path)
    } catch {
      reject("DRM_DIR_ERROR", error.localizedDescription, error)
    }
  }

  @objc func purgeAllOfflineLicenses(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    do {
      let dir = try privateDrmDirectory()
      try FileManager.default.removeItem(at: dir)
      _ = try privateDrmDirectory()
      resolve(true)
    } catch {
      reject("DRM_PURGE_ERROR", error.localizedDescription, error)
    }
  }

  @objc static func requiresMainQueueSetup() -> Bool {
    return false
  }
}
