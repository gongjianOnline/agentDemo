import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { MemoryService } from './memory.service';

@Controller('memory')
export class MemoryController {
  constructor(private readonly memoryService: MemoryService) {}

  /**
   * 按会话 ID 持续对话。
   * 请求体：{ "sessionId": "会话ID", "message": "本轮消息" }
   * 相同 sessionId 会带上之前的历史；不同 sessionId 各自一份上下文。
   * 会话还不存在时会先创建。
   */
  @Post('chat')
  chat(@Body() body: { sessionId: string; message: string }) {
    return this.memoryService.chat(body.sessionId, body.message);
  }

  /**
   * 按会话 ID 流式对话。
   * 请求体和 chat 相同：{ "sessionId": "会话ID", "message": "本轮消息" }
   * 响应是 SSE。每条 data 是 { "content": "增量文本" }，结束是 data: [DONE]。
   */
  @Post('chat-sse')
  chatSse(
    @Body() body: { sessionId: string; message: string },
    @Res() res: Response,
  ) {
    return this.memoryService.chatSse(body.sessionId, body.message, res);
  }

  /** 列出全部会话，不含完整消息。 */
  @Get('sessions')
  listSessions() {
    return this.memoryService.listSessions();
  }

  /** 按 ID 查出完整会话，含历史。 */
  @Get('sessions/:sessionId')
  getSession(@Param('sessionId') sessionId: string) {
    return this.memoryService.getSession(sessionId);
  }

  /**
   * 更新会话。
   * 请求体：{ "sessionId": "新ID", "title": "新标题", "history": [{ "role": "user", "content": "..." }] }
   * 三个字段都可选。传 history 会整份替换该会话的消息。
   */
  @Patch('sessions/:sessionId')
  updateSession(
    @Param('sessionId') sessionId: string,
    @Body()
    body: {
      sessionId?: string;
      title?: string;
      history?: { role: 'system' | 'user' | 'assistant'; content: string }[];
    },
  ) {
    return this.memoryService.updateSession(sessionId, body);
  }

  /** 删除会话。 */
  @Delete('sessions/:sessionId')
  deleteSession(@Param('sessionId') sessionId: string) {
    return this.memoryService.deleteSession(sessionId);
  }
}
