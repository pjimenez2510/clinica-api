import { ApiProperty } from '@nestjs/swagger';

/** AS-548. */
export class AssistantStatusDto {
  @ApiProperty({ description: 'La sede de la atención tiene el asistente encendido' }) // prettier-ignore
  active!: boolean;

  @ApiProperty({ enum: ['ok', 'unreachable', 'ceiling', 'not-configured'] })
  service!: 'ok' | 'unreachable' | 'ceiling' | 'not-configured';

  @ApiProperty({
    enum: ['ok', 'no-recognizer', 'no-voice-detection', 'unreachable'],
  })
  speech!: 'ok' | 'no-recognizer' | 'no-voice-detection' | 'unreachable';

  @ApiProperty({ description: 'Responde el guion de demostración, sin modelo' })
  demo!: boolean;
}
