import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';

import { CurrentUserService } from '../../shared/authorisation/current-user.service';
import { assertClinicWideScope } from '../../shared/authorisation/site-scope';
import { RequirePermission } from '../../shared/http/auth.decorators';
import { AttendanceImpactService } from './application/attendance-impact.service';
import { RoleNotFoundError, UserNotFoundError } from './domain/auth.errors';
import {
  AttendanceImpactDto,
  AttendanceImpactQueryDto,
  type AttendanceImpactResponse,
  RoleAttendanceImpactDto,
  RoleAttendanceImpactQueryDto,
  type RoleAttendanceImpactResponse,
} from './dto/auth-admin.dto';

/**
 * AU-068 (D-367 §2). Its own controller: one read with its own reason to
 * change, and `AuthAdminController` already translates for four services.
 */
@ApiTags('auth')
@Controller({ path: 'auth', version: '1' })
export class AttendanceImpactController {
  constructor(
    private readonly attendanceImpact: AttendanceImpactService,
    private readonly currentUser: CurrentUserService,
  ) {}

  /**
   * AU-068 (D-367 §2). What the proposed set of grants would take away from
   * somebody the agenda books: a preview, it writes nothing. A POST because
   * the set travels in the body, like the `PUT` it precedes.
   *
   * `user:manage` with `'query'` and the scope judged in the service, like
   * the `PUT`: the sites travel in the body, where the guard does not look.
   */
  @Post('users/:id/roles/attendance-impact')
  @RequirePermission('user:manage', 'query')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Sedes donde dejaría de poder atender, con sus citas futuras',
  })
  @ApiOkResponse({ type: AttendanceImpactDto })
  async previewAttendanceImpact(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AttendanceImpactQueryDto,
  ): Promise<AttendanceImpactResponse> {
    const items = await this.attendanceImpact.preview(
      id,
      dto.grants.map((grant) => ({
        roleId: grant.roleId,
        siteId: grant.siteId ?? null,
      })),
      new Date(),
      // AU-038: the caller's own resolved scope, never the request's.
      this.currentUser.requirePrincipal(),
    );
    if (items === null) throw new UserNotFoundError();
    return { items };
  }

  /**
   * AU-075 (D-368 §4). What a change of a role would take away from all its
   * holders at once: counts per site, no patient. `user:manage` global like
   * `PATCH roles/:id` and `PUT roles/:id/permissions`, which it precedes.
   */
  @Post('roles/:id/attendance-impact')
  @RequirePermission('user:manage', 'global')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Profesionales y citas que dejarían de poder atenderse con el rol propuesto',
  })
  @ApiOkResponse({ type: RoleAttendanceImpactDto })
  async previewRoleAttendanceImpact(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RoleAttendanceImpactQueryDto,
  ): Promise<RoleAttendanceImpactResponse> {
    // AU-076 (D-375 §2): the preview of a change only the clinic-wide
    // administration may make, and it counts every site.
    assertClinicWideScope(this.currentUser.requirePrincipal(), 'user:manage');
    const result = await this.attendanceImpact.previewRole(
      id,
      { active: dto.active, permissions: dto.permissions },
      new Date(),
    );
    if (result === null) throw new RoleNotFoundError();
    return result;
  }
}
