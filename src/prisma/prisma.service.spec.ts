import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('PrismaService transaction limits', () => {
  it('configures interactive transaction limits above the Prisma defaults but below the frontend mutation timeout', () => {
    const source = readFileSync(join(__dirname, 'prisma.service.ts'), 'utf8');
    expect(source).toMatch(/transactionOptions:\s*\{\s*maxWait:\s*5000,\s*timeout:\s*15000\s*\}/);
  });
});
