import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import protobuf from 'protobufjs';

const schema = protobuf.loadSync(fileURLToPath(new URL('../../entities.proto', import.meta.url)));
const output = new URL('../server/lib/entities.generated.json', import.meta.url);
await writeFile(output, `${JSON.stringify(schema.toJSON(), null, 2)}\n`);
