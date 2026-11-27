import protobuf from 'protobufjs/light.js';
import descriptor from './entities.generated.json';

const schema = protobuf.Root.fromJSON(descriptor).resolveAll();
export const ingressMessage = schema.lookupType('IngressMessage');
export const dshHistory = schema.lookupType('DshHistory');
export const dshMessage = schema.lookupType('DshMessage');

export const protobufContentType = 'application/x-protobuf';
export function isProtobuf(contentType: string | null | undefined): boolean {
  const type = contentType?.split(';')[0]?.trim().toLowerCase();
  return type === protobufContentType || type === 'application/protobuf';
}
