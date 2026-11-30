import {
  Controller,
  Get,
  Headers,
  NotFoundException,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Response } from 'express';

import type { Env } from '../../config/env.schema';
import { Public } from '../../http/auth.decorators';

import { ApiMetrics } from './api-metrics';
import { bearerMatches } from './metrics-token';

/**
 * AU-087. The scrape endpoint of Prometheus.
 *
 * `@Public()` because no USER session may open it — a clinician's token is
 * not a monitoring credential, and the scraper has no account — and closed
 * all the same: without `METRICS_TOKEN` it does not exist (404), and without
 * the token presented it is a 401. Caddy answers 404 to it from outside the
 * server, like `/health`.
 *
 * Out of the rate limit, like `/health`: the scraper polls on a clock and a
 * 429 would read as a gap. Every throttler is named, because a bare
 * `@SkipThrottle()` only skips the one called `default`.
 *
 * Out of the OpenAPI: no screen calls it, and the contract the web generates
 * its types from should not learn it exists.
 */
@ApiExcludeController()
@Controller({ path: 'metrics', version: '1' })
@Public()
export class MetricsController {
  private readonly token: string | undefined;

  constructor(
    private readonly metrics: ApiMetrics,
    config: ConfigService<Env, true>,
  ) {
    // `||` and not `??`: a `METRICS_TOKEN=` left empty is «not configured»
    // (404), as the schema reads it, not a token nobody can present.
    this.token = config.get('METRICS_TOKEN', { infer: true }) || undefined;
  }

  @Get()
  @SkipThrottle({ short: true, medium: true, long: true })
  async scrape(
    @Headers('authorization') authorization: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    if (this.token === undefined) throw new NotFoundException();
    if (!bearerMatches(authorization, this.token)) {
      throw new UnauthorizedException();
    }
    const { contentType, body } = await this.metrics.render();
    res.setHeader('Content-Type', contentType);
    return body;
  }
}
