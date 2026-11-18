import { Controller ,Post, Body} from '@nestjs/common';
import {PromptsService} from "./prompts.service"

@Controller('prompts')
export class PromptsController {
    constructor(private readonly promptsService:PromptsService){}

    @Post("translate")
    translate(@Body() body: { text: string; targetLanguage: string }){
        return this.promptsService.translate(body.text,body.targetLanguage);
    }
}
