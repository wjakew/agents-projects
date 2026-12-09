import type { ThrottlerStorage } from '@nestjs/throttler';
import type { RedisService } from './redis.service';

/** INCR z czasem życia ustawianym przy pierwszym trafieniu: okno stałe, wspólne dla wszystkich instancji API. */
const SCRIPT = `
local hits = redis.call('INCR', KEYS[1])
if hits == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then redis.call('PEXPIRE', KEYS[1], ARGV[1]); ttl = tonumber(ARGV[1]) end
return {hits, ttl}
`;

export class RedisThrottlerStorage implements ThrottlerStorage {
  constructor(private readonly redis: RedisService) {}

  async increment(key: string, ttl: number, limit: number, _block: number, name: string) {
    const [hits, pttl] = (await this.redis.client.eval(
      SCRIPT,
      1,
      this.redis.key('rl', name, key),
      String(ttl),
    )) as [number, number];
    const seconds = Math.ceil(pttl / 1000);
    return {
      totalHits: hits,
      timeToExpire: seconds,
      isBlocked: hits > limit,
      timeToBlockExpire: hits > limit ? seconds : 0,
    };
  }
}
