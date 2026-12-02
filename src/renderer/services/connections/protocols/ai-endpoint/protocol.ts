/** AI endpoint protocol (plan 7.9): registered by the protocol glob, like the others. */
import { defineProtocol } from '../../defineProtocol'
import { aiEndpointConnectionType } from '../../adapters/AiEndpointAdapter'

export default defineProtocol(aiEndpointConnectionType)
