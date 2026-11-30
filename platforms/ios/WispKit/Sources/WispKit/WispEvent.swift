import Foundation

/// A JSON value carried by an engine event.
public enum WispJSONValue: Decodable, Equatable, Sendable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([WispJSONValue])
    case object([String: WispJSONValue])

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() { self = .null }
        else if let value = try? container.decode(Bool.self) { self = .bool(value) }
        else if let value = try? container.decode(Double.self) { self = .number(value) }
        else if let value = try? container.decode(String.self) { self = .string(value) }
        else if let value = try? container.decode([WispJSONValue].self) { self = .array(value) }
        else { self = .object(try container.decode([String: WispJSONValue].self)) }
    }

    fileprivate var foundationValue: Any {
        switch self {
        case .null: return NSNull()
        case let .bool(value): return value
        case let .number(value): return value
        case let .string(value): return value
        case let .array(value): return value.map(\.foundationValue)
        case let .object(value): return value.mapValues(\.foundationValue)
        }
    }
}

/// An engine notification with its complete JSON payload, independent of the native instance.
public struct WispEvent: Decodable, Equatable, Sendable {
    /// The event, statechange or input discriminator from the C ABI.
    public let type: String
    /// The original event keys, including fields introduced by newer engines.
    public let payload: [String: WispJSONValue]
    /// The event fields as Foundation values for callers using the callback API.
    public var fields: [String: Any] { payload.mapValues(\.foundationValue) }

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let payload = try container.decode([String: WispJSONValue].self)
        guard case let .string(type)? = payload["type"] else {
            throw DecodingError.dataCorruptedError(in: container, debugDescription: "Missing event type.")
        }
        self.type = type
        self.payload = payload
    }
}

@MainActor
final class WispEventStreams {
    private var continuations: [UUID: AsyncStream<WispEvent>.Continuation] = [:]

    func subscribe(
        bufferingPolicy: AsyncStream<WispEvent>.Continuation.BufferingPolicy
    ) -> AsyncStream<WispEvent> {
        let id = UUID()
        return AsyncStream(bufferingPolicy: bufferingPolicy) { continuation in
            continuations[id] = continuation
            continuation.onTermination = { [weak self] _ in
                Task { @MainActor in self?.continuations.removeValue(forKey: id) }
            }
        }
    }

    var hasSubscribers: Bool { !continuations.isEmpty }

    func publish(_ events: [WispEvent]) {
        for continuation in continuations.values {
            for event in events {
                continuation.yield(event)
            }
        }
    }

    deinit {
        for continuation in continuations.values {
            continuation.finish()
        }
    }
}
