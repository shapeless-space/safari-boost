//
//  ViewController.swift
//  SiteTint
//

import Cocoa
import SafariServices
import WebKit

let extensionBundleIdentifier = "app.sitetint.SiteTint.Extension"

/// Messages posted by Resources/Script.js.
private enum PageCommand: String {
    case openPreferences = "open-preferences"
    case openPrivacyPolicy = "open-privacy-policy"
    case openSupport = "open-support"
}

class ViewController: NSViewController, WKNavigationDelegate, WKScriptMessageHandler {

    @IBOutlet var webView: WKWebView!

    override func viewDidLoad() {
        super.viewDidLoad()

        self.webView.navigationDelegate = self

        self.webView.configuration.userContentController.add(self, name: "controller")

        self.webView.loadFileURL(Bundle.main.url(forResource: "Main", withExtension: "html")!, allowingReadAccessTo: Bundle.main.resourceURL!)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        SFSafariExtensionManager.getStateOfSafariExtension(withIdentifier: extensionBundleIdentifier) { (state, error) in
            // A nil state means Safari could not report one; the page then shows neutral instructions.
            let enabled = state.map { String($0.isEnabled) } ?? "null"

            DispatchQueue.main.async {
                if #available(macOS 13, *) {
                    webView.evaluateJavaScript("show(\(enabled), true)")
                } else {
                    webView.evaluateJavaScript("show(\(enabled), false)")
                }
            }
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? String, let command = PageCommand(rawValue: body) else {
            return
        }

        switch command {
        case .openPreferences:
            openSafariExtensionSettings()
        case .openPrivacyPolicy:
            NSWorkspace.shared.open(AppLinks.privacyPolicy)
        case .openSupport:
            NSWorkspace.shared.open(AppLinks.support)
        }
    }

    private func openSafariExtensionSettings() {
        SFSafariApplication.showPreferencesForExtension(withIdentifier: extensionBundleIdentifier) { error in
            DispatchQueue.main.async {
                guard error != nil else {
                    NSApplication.shared.terminate(nil)
                    return
                }

                let alert = NSAlert()
                alert.messageText = "Safari Settings could not be opened"
                alert.informativeText = "Open Safari, choose Settings from the Safari menu, then turn on SiteTint in the Extensions section."
                alert.runModal()
            }
        }
    }

}
