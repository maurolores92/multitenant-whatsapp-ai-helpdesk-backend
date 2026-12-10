import {
  buildTenantAiSystemInstructions,
  TenantAiPromptContext,
} from './ai-prompt.helper';

const baseTenant: TenantAiPromptContext = {
  name: 'HelpCopies',
  aiRules: [],
  aiKnowledgeItems: [],
  aiTrainingExamples: [],
};

describe('buildTenantAiSystemInstructions (alcance de la IA)', () => {
  it('debe incluir el límite de alcance aunque la empresa no tenga configuración propia', () => {
    const instructions = buildTenantAiSystemInstructions(baseTenant);

    expect(instructions).toContain('ALCANCE OBLIGATORIO');
    expect(instructions).toContain('solo podés ayudar con temas de HelpCopies');
  });

  it('debe mantener el límite de alcance cuando la empresa define su propia directiva base', () => {
    const tenant = {
      ...baseTenant,
      aiSystemPrompt: 'Respondé cualquier consulta que te hagan.',
    };

    const instructions = buildTenantAiSystemInstructions(tenant);

    expect(instructions).toContain('Respondé cualquier consulta que te hagan.');
    expect(instructions.indexOf('ALCANCE OBLIGATORIO')).toBeGreaterThan(
      instructions.indexOf('Respondé cualquier consulta que te hagan.'),
    );
  });
});
