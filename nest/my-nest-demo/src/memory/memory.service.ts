import { Injectable } from '@nestjs/common';
import { ChatOllama } from '@langchain/ollama';
import {
  AIMessage,
  HumanMessage,
  SystemMessage,
  type BaseMessage,
} from '@langchain/core/messages';
import { config } from '../config';

const memorySystemPrompt =
  '你是一个对话助手。必须结合同一会话里已经发生的对话来回答，不要把后续消息当成全新的开场。';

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
   * 按会话 ID 保存消息历史。
   * 同一个 sessionId 会复用同一份数组，不同 sessionId 互不影响。
   */
  private sessions = new Map<string, BaseMessage[]>();

  /**
   * 带会话记忆的聊天。
   * 先按 sessionId 取出历史，把本轮用户消息接上去，整份历史一起发给模型。
   * 模型回复再写回这份历史，下次相同 sessionId 就能接着聊。
   * @param sessionId 前端传入的会话 ID
   * @param message 本轮用户消息
   */
  async chat(sessionId: string, message: string) {
    const id = sessionId.trim();
    const text = message.trim();
    const history = this.getOrCreateHistory(id);

    history.push(new HumanMessage(text));
    const response = await this.chatOllama.invoke(history);
    const answer = messageText(response.content);
    history.push(new AIMessage(answer));

    return {
      sessionId: id,
      question: text,
      answer,
      history: history.map(serializeMessage),
    };
  }

  /** 没有这份会话时先放一条系统提示，再把数组存进 Map。 */
  private getOrCreateHistory(sessionId: string) {
    const existing = this.sessions.get(sessionId);
    if (existing) {
      return existing;
    }
    const history: BaseMessage[] = [new SystemMessage(memorySystemPrompt)];
    this.sessions.set(sessionId, history);
    return history;
  }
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
function serializeMessage(message: BaseMessage) {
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
