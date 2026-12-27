import { defineNode } from '@/engine/defineNode'
import type { NodeDefinition } from '@/stores/nodes'

const definition: NodeDefinition = {
  id: 'http-request',
  name: 'HTTP Request',
  version: '2.0.0',
  category: 'connectivity',
  description: 'Make HTTP/REST API requests with optional template support',
  icon: 'globe',
  platforms: ['web', 'electron'],
  inputs: [
    { id: 'connectionId', type: 'string', label: 'Connection' },
    { id: 'templateId', type: 'string', label: 'Template' },
    { id: 'params', type: 'data', label: 'Params' },
    { id: 'url', type: 'string', label: 'URL' },
    { id: 'headers', type: 'data', label: 'Headers' },
    { id: 'body', type: 'data', label: 'Body' },
    { id: 'trigger', type: 'trigger', label: 'Fetch' },
  ],
  outputs: [
    { id: 'response', type: 'data', label: 'Response' },
    { id: 'status', type: 'number', label: 'Status' },
    { id: 'error', type: 'string', label: 'Error' },
    { id: 'loading', type: 'boolean', label: 'Loading' },
  ],
  controls: [
    {
      id: 'connectionId',
      type: 'connection',
      label: 'Connection',
      default: '',
      props: { protocol: 'http', placeholder: 'Select HTTP connection...' },
    },
    {
      id: 'templateId',
      type: 'template-select',
      label: 'Template',
      default: '',
      props: { connectionControlId: 'connectionId', allowInline: true },
    },
    {
      id: 'url',
      type: 'text',
      label: 'URL',
      default: '',
      when: { templateId: '' },
      props: { placeholder: '/path or https://...' },
    },
    {
      id: 'method',
      type: 'select',
      label: 'Method',
      default: 'GET',
      when: { templateId: '' },
      props: { options: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'] },
    },
    {
      id: 'timeout',
      type: 'number',
      label: 'Timeout (ms)',
      default: 30000,
      props: { min: 1000, max: 120000, step: 1000 },
    },
  ],
  tags: ['http', 'request', 'rest', 'api', 'fetch', 'get', 'post', 'webhook', 'url'],
  info: {
    overview: 'Makes HTTP and REST API requests with support for all standard methods and optional request templates. You can use a shared connection for base URL and authentication, or specify a full URL directly. Responses are output as parsed data along with the status code. A request runs in the background, so the flow keeps running while it waits: Loading is on until the response arrives, the last response stays on the outputs meanwhile, and a Fetch while a request is in flight is ignored. Stop cancels a request in flight.',
    tips: [
      'Use a connection with templates for APIs you call repeatedly to avoid duplicating URL and header configuration.',
      'Put an API key in the connection\'s Headers: it is hidden once saved, and sent only to that connection\'s own address.',
      'Connect a trigger node to control when the request fires rather than letting it run on every input change.',
      'Check the Loading output to show a spinner or disable controls while a request is in flight.',
    ],
    pairsWith: ['json-parse', 'json-stringify', 'trigger', 'function', 'console'],
  },
}

export default defineNode({ definition })
