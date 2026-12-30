//
//  AppLinks.swift
//  SiteTint
//

import Foundation

/// Public pages linked from the app. Keep in sync with docs/app-store/listing.json
/// (checked by tests/unit/release.test.js).
enum AppLinks {
    static let privacyPolicy = URL(string: "https://github.com/shapeless-space/safari-boost/blob/main/PRIVACY.md")!
    static let support = URL(string: "https://github.com/shapeless-space/safari-boost/blob/main/SUPPORT.md")!
}
