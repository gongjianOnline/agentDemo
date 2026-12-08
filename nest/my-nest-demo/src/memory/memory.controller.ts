import { Body, Controller, Post } from '@nestjs/common';
import { MemoryService } from './memory.service';

@Controller('memory')
export class MemoryController {
  constructor(private readonly memoryService: MemoryService) {}

  /**
   * 按会话 ID 持续对话。
   * 请求体：{ "sessionId": "会话ID", "message": "本轮消息" }
   * 相同 sessionId 会带上之前的历史；不同 sessionId 各自一份上下文。
   */
  @Post('chat')
  chat(@Body() body: { sessionId: string; message: string }) {
    return this.memoryService.chat(body.sessionId, body.message);
  }


}
