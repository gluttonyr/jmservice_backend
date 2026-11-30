import { Controller, ForbiddenException, Get, Query, Req, UseGuards } from '@nestjs/common';
import { AdminGuard } from '../auth/admin.guard';
import { AuthGuard } from '@nestjs/passport';
import { StatsService } from './stats.service';
import { ApiResponse } from '../common/api-response.interface';
import { UtilisateurService } from 'src/utilisateur/utilisateur.service';
import { UserRole } from 'src/utilisateur/enums/user-role.enum';

@Controller('admin/stats')
@UseGuards(AuthGuard('jwt'))
export class StatsController {
  constructor(
    private readonly statsService: StatsService,
    private readonly utilisateurService: UtilisateurService,
  ) {}

  @Get()
  async getDashboardStats(@Req() req: any): Promise<ApiResponse> {
    const user = await this.utilisateurService.findUserById(req.user.userId);
    if (user?.role !== UserRole.ADMIN) {
      throw new ForbiddenException("Vous n'êtes pas autorisé à accéder à cette ressource");
    }

    const data = await this.statsService.getAdminDashboardStats();
    return { data, message: 'Statistiques admin', status: 200 };
  }

  // Totals of deposits and withdrawals over a period: ?du=YYYY-MM-DD&au=YYYY-MM-DD (today when absent).
  @UseGuards(AdminGuard)
  @Get('transactions')
  async getTransactionStats(@Query('du') du?: string, @Query('au') au?: string): Promise<ApiResponse> {
    const data = await this.statsService.getTransactionStats(du, au);
    return { data, message: 'Statistiques des transactions', status: 200 };
  }
}
