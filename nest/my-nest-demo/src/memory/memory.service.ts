import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ChatOllama } from '@langchain/ollama';
import {
  AIMessage,
  HumanMessage,
  SystemMessage,
  type BaseMessage,
} from '@langchain/core/messages';
import type { Response } from 'express';
import { config } from '../config';

const memorySystemPrompt =
  '你是一个对话助手。必须结合同一会话里已经发生的对话来回答，不要把后续消息当成全新的开场。';

type SessionMessage = {
  role: 'system' | 'user' | 'assistant';
  content: string;
};

type SessionRecord = {
  sessionId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  history: BaseMessage[];
};

@Injectable()
export class MemoryService {
  private chatOllama = new ChatOllama({
    model: config.ollama.chatModel,
    baseUrl: config.ollama.host,
    temperature: config.ollama.temperature,
    think: false,
    numPredict: 512,
  });

  /**
   * 按会话 ID 保存会话。
   * 同一个 sessionId 会复用同一条记录，不同 sessionId 互不影响。
   */
  private sessions = new Map<string, SessionRecord>();

  /** 列出全部会话，不含完整消息，只带条数。 */
  listSessions() {
    return [...this.sessions.values()].map((record) => ({
      sessionId: record.sessionId,
      title: record.title,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      messageCount: record.history.length,
    }));
  }

  /** 按 ID 查出完整会话，含历史。 */
  getSession(sessionId: string) {
    return serializeSession(this.requireSession(sessionId));
  }

  /**
   * 更新会话。
   * 可以改标题、改 ID，也可以整份替换历史。
   */
  updateSession(
    sessionId: string,
    patch: {
      sessionId?: string;
      title?: string;
      history?: SessionMessage[];
    },
  ) {
    const record = this.requireSession(sessionId);
    const nextId = patch.sessionId?.trim();
    if (nextId && nextId !== record.sessionId) {
      if (this.sessions.has(nextId)) {
        throw new ConflictException(`会话「${nextId}」已存在`);
      }
      this.sessions.delete(record.sessionId);
      record.sessionId = nextId;
      this.sessions.set(nextId, record);
    }
    if (patch.title !== undefined) {
      record.title = patch.title.trim() || record.title;
    }
    if (patch.history) {
      record.history = patch.history.map(toBaseMessage);
    }
    record.updatedAt = new Date().toISOString();
    return serializeSession(record);
  }

  /** 删除会话。不存在则报错。 */
  deleteSession(sessionId: string) {
    const id = sessionId.trim();
    if (!this.sessions.delete(id)) {
      throw new NotFoundException(`未找到会话「${id}」`);
    }
    return { sessionId: id, deleted: true };
  }

  /**
   * 带会话记忆的聊天。
   * 先按 sessionId 取出历史，把本轮用户消息接上去，整份历史一起发给模型。
   * 模型回复再写回这份历史，下次相同 sessionId 就能接着聊。
   * 会话还不存在时会先创建。
   */
  async chat(sessionId: string, message: string) {
    const id = sessionId.trim();
    const text = message.trim();
    const record = this.getOrCreateSession(id);

    record.history.push(new HumanMessage(text));
    if (record.title === '新会话') {
      record.title = text.slice(0, 20);
    }
    const response = await this.chatOllama.invoke(record.history);
    const answer = messageText(response.content);
    this.commitAnswer(record, answer);

    return {
      sessionId: record.sessionId,
      question: text,
      answer,
      history: record.history.map(serializeMessage),
    };
  }

  /**
   * 带会话记忆的流式聊天。
   * 会话规则和 chat 一样：相同 sessionId 接着聊，不存在则先创建。
   * 每个 token 写成一条 SSE data，结束后再把完整回复写进历史。
   */
  async chatSse(sessionId: string, message: string, res: Response) {
    const id = sessionId.trim();
    const text = message.trim();
    const record = this.getOrCreateSession(id);

    record.history.push(new HumanMessage(text));
    if (record.title === '新会话') {
      record.title = text.slice(0, 20);
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('Transfer-Encoding', 'chunked');
    res.setHeader('Access-Control-Allow-Origin', '*');

    let answer = '';
    try {
      const stream = await this.chatOllama.stream(record.history);
      for await (const chunk of stream) {
        const delta = messageText(chunk.content);
        if (!delta) {
          continue;
        }
        answer += delta;
        res.write(`data: ${JSON.stringify({ content: delta })}\n\n`);
      }
      this.commitAnswer(record, answer);
      res.write(
        `data: ${JSON.stringify({
          sessionId: record.sessionId,
          done: true,
        })}\n\n`,
      );
      res.write('data: [DONE]\n\n');
      res.end();
    } catch (error) {
      const reason =
        error instanceof Error ? error.message : '流式生成失败';
      res.write(`data: ${JSON.stringify({ error: reason })}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
    }
  }

  /** 把模型完整回复写进会话历史，并刷新更新时间。 */
  private commitAnswer(record: SessionRecord, answer: string) {
    record.history.push(new AIMessage(answer));
    record.updatedAt = new Date().toISOString();
  }

  private requireSession(sessionId: string) {
    const id = sessionId.trim();
    const record = this.sessions.get(id);
    if (!record) {
      throw new NotFoundException(`未找到会话「${id}」`);
    }
    return record;
  }

  /** 没有这份会话时先放一条系统提示，再把记录存进 Map。 */
  private getOrCreateSession(sessionId: string) {
    const existing = this.sessions.get(sessionId);
    if (existing) {
      return existing;
    }
    const now = new Date().toISOString();
    const record: SessionRecord = {
      sessionId,
      title: '新会话',
      createdAt: now,
      updatedAt: now,
      history: [new SystemMessage(memorySystemPrompt)],
    };
    this.sessions.set(sessionId, record);
    return record;
  }
}

function toBaseMessage(message: SessionMessage): BaseMessage {
  if (message.role === 'system') {
    return new SystemMessage(message.content);
  }
  if (message.role === 'user') {
    return new HumanMessage(message.content);
  }
  return new AIMessage(message.content);
}

function serializeSession(record: SessionRecord) {
  return {
    sessionId: record.sessionId,
    title: record.title,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    history: record.history.map(serializeMessage),
  };
}

/** 模型消息的 content 可能是字符串，也可能是带 text 的内容块。统一收成一段文本。 */
function messageText(content: unknown) {
  if (typeof content === 'string') {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') {
          return part;
        }
        if (part && typeof part === 'object' && 'text' in part) {
          return String(part.text ?? '');
        }
        return '';
      })
      .join('');
  }
  return content == null ? '' : JSON.stringify(content);
}

/** 把 LangChain 消息收成前端能直接展示的普通对象。 */
function serializeMessage(message: BaseMessage): SessionMessage {
  const role =
    message.type === 'system'
      ? 'system'
      : message.type === 'human'
        ? 'user'
        : 'assistant';
  return {
    role,
    content: messageText(message.content),
  };
}
