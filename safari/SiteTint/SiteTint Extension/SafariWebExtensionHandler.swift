//
//  SafariWebExtensionHandler.swift
//  SiteTint Extension
//

import SafariServices

/// Required principal class. SiteTint runs entirely in its web extension and sends no native messages.
class SafariWebExtensionHandler: NSObject, NSExtensionRequestHandling {

    func beginRequest(with context: NSExtensionContext) {
        context.completeRequest(returningItems: nil, completionHandler: nil)
    }

}
