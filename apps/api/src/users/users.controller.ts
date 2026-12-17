import {
  type CreatedUserDto,
  type CreateUserInput,
  createUserSchema,
  type UpdateUserInput,
  type UserDto,
  type UsersSettingsDto,
  updateUserSchema,
} from '@ap/shared';
import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { TotpService } from '../auth/totp.service';
import { type AuthUser, CurrentUser, Roles } from '../common/decorators';
import { ZodPipe } from '../common/zod.pipe';
import { UsersService } from './users.service';

@Controller('users')
export class UsersController {
  constructor(
    private readonly users: UsersService,
    private readonly totp: TotpService,
  ) {}

  /** Konto bez zaproszenia; odpowiedź zawiera hasło tymczasowe (jedyny raz). */
  @Roles('admin')
  @Post()
  create(
    @CurrentUser() actor: AuthUser,
    @Body(new ZodPipe(createUserSchema)) body: CreateUserInput,
  ): Promise<CreatedUserDto> {
    return this.users.create(actor, body);
  }

  /** Reset weryfikacji dwuetapowej (zgubiony telefon): użytkownik skonfiguruje TOTP przy następnym logowaniu. */
  @Roles('admin')
  @Post(':id/reset-totp')
  @HttpCode(204)
  async resetTotp(@CurrentUser() actor: AuthUser, @Param('id', new ParseUUIDPipe()) id: string) {
    await this.totp.adminReset(actor, id);
  }

  /** Co serwer pozwala ustawić w panelu Użytkownicy (konta pokazowe tylko z DEMO_ACCOUNTS=true). */
  @Roles('admin')
  @Get('settings')
  settings(): UsersSettingsDto {
    return this.users.settings();
  }

  /** Lista dostępna dla wszystkich zalogowanych: potrzebna do przypisywania zadań. */
  @Get()
  list(): Promise<UserDto[]> {
    return this.users.list();
  }

  @Roles('admin')
  @Patch(':id')
  update(
    @CurrentUser() actor: AuthUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body(new ZodPipe(updateUserSchema)) body: UpdateUserInput,
  ): Promise<UserDto> {
    return this.users.update(actor, id, body);
  }
}
