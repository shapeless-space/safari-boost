//
//  AppDelegate.swift
//  SiteTint
//

import Cocoa

@main
class AppDelegate: NSObject, NSApplicationDelegate {

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        return true
    }

    @IBAction func openSupport(_ sender: Any?) {
        NSWorkspace.shared.open(AppLinks.support)
    }

    @IBAction func openPrivacyPolicy(_ sender: Any?) {
        NSWorkspace.shared.open(AppLinks.privacyPolicy)
    }

}
