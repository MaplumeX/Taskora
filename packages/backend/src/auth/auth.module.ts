import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { JwtStrategy } from './jwt.strategy';
import { PatService } from './pat.service';
import { PatController } from './pat.controller';
import { JwtAuthGuard } from './jwt-auth.guard';

@Global()
@Module({
  imports: [
    PassportModule,
    JwtModule.register({
      secret: process.env.JWT_SECRET ?? 'fallback-secret',
      signOptions: { expiresIn: '15m' },
    }),
  ],
  controllers: [AuthController, PatController],
  providers: [AuthService, PatService, JwtStrategy, JwtAuthGuard],
  exports: [AuthService, PatService, JwtAuthGuard],
})
export class AuthModule {}
