//
//  Item.swift
//  agents-project-ios
//
//  Created by Jakub Wawak on 15/12/2026.
//

import Foundation
import SwiftData

@Model
final class Item {
    var timestamp: Date
    
    init(timestamp: Date) {
        self.timestamp = timestamp
    }
}
