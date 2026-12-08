import { Controller, Post, Body } from '@nestjs/common';
import { PromptsService } from './prompts.service';

@Controller('prompts')
export class PromptsController {
  constructor(private readonly promptsService: PromptsService) {}

  @Post('translate')
  translate(@Body() body: { text: string; targetLanguage: string }) {
    return this.promptsService.translate(body.text, body.targetLanguage);
  }

  @Post('summarize')
  summarize(@Body() body: { text: string }) {
    return this.promptsService.summarize(body.text);
  }

  @Post('classifyText')
  classifyText(@Body() body: { text: string }) {
    return this.promptsService.classifyText(body.text);
  }

  

}
