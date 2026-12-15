import {
  Injectable,
  type NestInterceptor,
  type ExecutionContext,
  type CallHandler,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { auditContext } from './audit-context';
import type { JwtPayload } from '../auth/auth.service';
@Injectable()
export class AuditContextInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context
      .switchToHttp()
      .getRequest<{
        method: string;
        user?: JwtPayload;
        body?: unknown;
        headers: Record<string, string | string[] | undefined>;
      }>();
    if (req.method === 'GET' || !req.user) return next.handle();
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const values: unknown[] = [
      'motivoAlteracao',
      'motivo',
      'justificativa',
    ].map((key) => Reflect.get(body, key));
    const reason = values.find((v): v is string => typeof v === 'string');
    const key = req.headers['idempotency-key'];
    const store = {
      atorId: req.user.sub,
      motivo: reason?.trim() ?? '',
      chave: typeof key === 'string' ? key : '',
    };
    return new Observable((subscriber) =>
      auditContext.run(store, () => next.handle().subscribe(subscriber)),
    );
  }
}
