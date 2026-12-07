import { ExecutionContext, Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

/**
 * Like AuthGuard('jwt'), but never rejects the request.
 * A valid token sets req.user; a missing, invalid or expired token leaves req.user null,
 * so the request is handled as a guest. Use only on public routes whose response depends
 * on who is asking (e.g. hiding shop contact details from guests).
 */
@Injectable()
export class OptionalJwtAuthGuard extends AuthGuard('jwt') {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    try {
      await super.canActivate(context);
    } catch {
      // Invalid token: continue as guest.
    }
    return true;
  }

  handleRequest<TUser = any>(_err: any, user: any): TUser {
    return (user || null) as TUser;
  }
}
