// SPDX-License-Identifier: Apache-2.0
import { test, expect } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import type { Node, Edge } from 'reactflow';
import type { FlowNodeData } from '../../src/types/flow';
import type { NetworkValidationResult } from '../../src/types/validation';

// ES Modulesで__dirnameを取得
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// テストケース定義をJSONから読み込み
const testCasesPath = path.join(__dirname, '../fixtures/test-cases.json');
const testCasesData = JSON.parse(fs.readFileSync(testCasesPath, 'utf-8'));

for (const testCase of testCasesData.testCases) {
  test(testCase.name, async ({ page }) => {
    // 1. ページを開く
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    
    // 2. JSONデータを読み込み
    const flowDataPath = path.join(__dirname, '../fixtures', testCase.flowDataPath);
    const flowData = JSON.parse(fs.readFileSync(flowDataPath, 'utf-8'));
    
    // 3. ファイルアップロード経由でデータを読み込む（Import JSON）
    const jsonBlob = JSON.stringify(flowData);
    
    // ファイル入力を作成してアップロード
    const fileChooserPromise = page.waitForEvent('filechooser');
    await page.locator('button:has-text("Import JSON")').click();
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles({
      name: testCase.flowDataPath,
      mimeType: 'application/json',
      buffer: Buffer.from(jsonBlob)
    });
    
    // 4. データ読み込み完了を待機（ノードが描画されるまで）
    await page.waitForTimeout(1500);
    
    // 5. 構成チェックボタンをクリック
    const validateButton = page.locator('button:has-text("構成チェック")');
    await validateButton.click();
    
    // 6. ValidationPanelが表示されるまで待機
    // 接続テーブルJSONの非同期読み込みを考慮して、最大10秒待機
    const validationPanel = page.locator('[data-testid="validation-panel"]');
    await validationPanel.waitFor({ state: 'visible', timeout: 10000 });
    
    // ValidationPanelのコンテンツが描画されるまで追加で待機
    await page.waitForTimeout(500);
    
    // 7. ValidationPanelの検証結果を確認
    const errorElements = validationPanel.locator('[data-testid="validation-item-error"]');
    let errorCount = await errorElements.count();
    
    if (errorCount === 0) {
      const altErrorElements = validationPanel.locator('[data-severity="error"]');
      errorCount = await altErrorElements.count();
    }

    if (testCase.expectedResult === 'OK') {
      console.log(`  ✓ エラー${errorCount}件 (期待: OK) → ${errorCount === 0 ? '✅ 合格' : '❌ 不合格'}`);
      expect(errorCount).toBe(0);
    } else {
      console.log(`  ✓ エラー${errorCount}件 (期待: NG) → ${errorCount > 0 ? '✅ 合格' : '❌ 不合格'}`);
      expect(errorCount).toBeGreaterThan(0);
    }
  });
}

test.describe('MX-R configuration support', () => {
  const models = ['MXR300-16', 'MXR300-32', 'MXR300-64', 'MXR500-128', 'MXR500-256'];

  function unit(
    id: string,
    label: string,
    stationType: 'master' | 'local' | 'remote',
    firmwareVersion: number
  ): Node<FlowNodeData> {
    return {
      id,
      type: 'deviceClass',
      position: { x: id === 'master' ? 100 : 350, y: 150 },
      data: {
        label,
        modelName: label,
        stationType,
        firmwareVersion,
        isMaster: stationType === 'master',
        stationNumber: stationType === 'master' ? 0 : 1,
        deviceClass: 'B',
        speed: '1G',
        portCount: 2,
        protocolVersion: '2.0',
        supportsMulticastFilter: true,
        isRingCapable: false,
        maxStations: 254
      }
    };
  }

  const edges: Edge[] = [
    {
      id: 'link',
      source: 'master',
      target: 'local',
      sourceHandle: 'port1_out',
      targetHandle: 'port1_in'
    }
  ];

  test('MX-R multicast allows valid Class B connections at both speeds and checks cycle settings', async ({
    page
  }) => {
    await page.goto('/');
    const validateMulticast = (nodes: Node<FlowNodeData>[]): Promise<NetworkValidationResult> =>
      page.evaluate(
        async ({ nodes, edges }) => {
          const modulePath = '/src/services/rules/index.ts';
          const { validateNetwork } = await import(modulePath);
          return validateNetwork(nodes, edges, 'multicast');
        },
        { nodes, edges }
      );

    const ethernet: Node<FlowNodeData> = {
      id: 'local',
      position: { x: 350, y: 150 },
      data: { label: 'Ethernet device', stationType: 'ethernet-device', speed: '1G' }
    };

    for (const model of models) {
      const master = unit('master', model, 'master', 8);
      const result1G = await validateMulticast([master, ethernet]);
      expect(result1G.valid, `${model} at 1G`).toBe(true);

      const local = unit('local', 'RJ71GN11-T2', 'local', 30);
      master.data.speed = '100M';
      local.data.speed = '100M';
      local.data.cycleSetting = 'BASIC';
      const result100M = await validateMulticast([master, local]);
      expect(result100M.valid, `${model} at 100M`).toBe(true);

      local.data.cycleSetting = 'LOW';
      const invalid = await validateMulticast([master, local]);
      expect(invalid.valid, `${model} at 100M with a slow cycle`).toBe(false);
      expect(invalid.results).toContainEqual(
        expect.objectContaining({ status: 'DENY', details: expect.stringContaining('通信周期設定') })
      );
    }
  });

  test('MX-F still rejects multicast mode', async ({ page }) => {
    await page.goto('/');
    const result: NetworkValidationResult = await page.evaluate(
      async ({ nodes, edges }) => {
        const modulePath = '/src/services/rules/index.ts';
        const { validateNetwork } = await import(modulePath);
        return validateNetwork(nodes, edges, 'multicast');
      },
      { nodes: [unit('master', 'MXF100-8-N32', 'master', 8), unit('local', 'MR-J5-G', 'remote', 8)], edges }
    );
    expect(result.valid).toBe(false);
    expect(result.results).toContainEqual(
      expect.objectContaining({
        status: 'DENY',
        message: 'MX-Fはマルチキャストモードに対応していません'
      })
    );
  });

  for (const model of models) {
    for (const role of ['master', 'local'] as const) {
      test(`${model} ${role}: Ver07 rejected, Ver08 allowed`, async ({ page }) => {
        await page.goto('/');
        for (const fw of [7, 8]) {
          const nodes =
            role === 'master'
              ? [unit('master', model, 'master', fw), unit('local', 'RJ71GN11-T2', 'local', 30)]
              : [unit('master', 'RJ71GN11-T2', 'master', 30), unit('local', model, 'local', fw)];
          const result: NetworkValidationResult = await page.evaluate(
            async ({ nodes, edges }) => {
              const modulePath = '/src/services/rules/index.ts';
              const { validateNetwork } = await import(modulePath);
              return validateNetwork(nodes, edges, 'unicast');
            },
            { nodes, edges }
          );
          expect(result.valid).toBe(fw === 8);
          const errors = result.results.filter((item) => item.status === 'DENY');
          if (fw === 7) {
            expect(errors).toHaveLength(1);
            expect(errors[0]).toMatchObject({
              severity: 'error',
              nodeIds: [role === 'master' ? 'master' : 'local']
            });
            expect(errors[0].message).toContain(
              role === 'master' ? 'ローカル局を接続できません' : 'ローカル局に設定できません'
            );
          } else {
            expect(errors).toHaveLength(0);
          }
        }
      });
    }
  }

  test('Ver07 master still accepts remote stations; MX-F still rejects local stations', async ({
    page
  }) => {
    await page.goto('/');
    for (const model of ['MXR300-16', 'MXF100-8-N32']) {
      const nodes = [
        unit('master', model, 'master', 7),
        unit('local', 'RJ71GN11-T2', model.startsWith('MXR') ? 'remote' : 'local', 30)
      ];
      const result: NetworkValidationResult = await page.evaluate(
        async ({ nodes, edges }) => {
          const modulePath = '/src/services/rules/index.ts';
          const { validateNetwork } = await import(modulePath);
          return validateNetwork(nodes, edges, 'unicast');
        },
        { nodes, edges }
      );
      expect(result.valid).toBe(model.startsWith('MXR'));
      if (model.startsWith('MXF')) {
        expect(
          result.results.some(
            (item) => item.status === 'DENY' && item.message.includes('ローカル局')
          )
        ).toBe(true);
      }
    }
  });

  test('bulk placement defaults to Ver08 and local firmware downgrade is reported by validation', async ({
    page
  }) => {
    await page.goto('/');
    await page.getByText('MXコントローラ', { exact: true }).first().click();
    const card = page
      .locator('[draggable="true"]')
      .filter({ has: page.getByText('MXR300-16', { exact: true }) });
    await card.locator('input[type="number"]').fill('2');
    await card.getByRole('button', { name: '追加', exact: true }).click();
    await expect(page.locator('.react-flow__node')).toHaveCount(2);
    const nodes = (await page.evaluate(async () => {
      const modulePath = '/src/store/flowStore.ts';
      const { useFlowStore } = await import(modulePath);
      return useFlowStore.getState().nodes;
    })) as Node<FlowNodeData>[];
    expect(nodes.map((node) => node.data.stationType)).toEqual(['master', 'local']);
    expect(nodes.map((node) => node.data.firmwareVersion)).toEqual([8, 8]);
    expect(nodes.map((node) => node.data.stationNumber)).toEqual([0, 1]);
    const local = page.locator(`.react-flow__node[data-id="${nodes[1].id}"]`);
    await local.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'パラメータ設定...' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('ファームウェアバージョン').fill('7');
    await dialog.getByRole('button', { name: '保存', exact: true }).click();
    await expect(dialog).not.toBeVisible();
    const updatedNodes = (await page.evaluate(async () => {
      const modulePath = '/src/store/flowStore.ts';
      const { useFlowStore } = await import(modulePath);
      return useFlowStore.getState().nodes;
    })) as Node<FlowNodeData>[];
    expect(updatedNodes.find((node) => node.data.stationType === 'local')?.data.firmwareVersion).toBe(7);
    await page.evaluate(async () => {
      const modulePath = '/src/store/flowStore.ts';
      const { useFlowStore } = await import(modulePath);
      const nodes = useFlowStore.getState().nodes;
      const master = nodes.find((node) => node.data.stationType === 'master');
      const local = nodes.find((node) => node.data.stationType === 'local');
      if (!master || !local) throw new Error('MX-R master/local pair was not placed');
      useFlowStore.getState().setEdges(() => [
        { id: 'master-local', source: master.id, target: local.id }
      ]);
    });

    await page.locator('button:has-text("構成チェック")').click();
    const validationPanel = page.locator('[data-testid="validation-panel"]');
    await validationPanel.waitFor({ state: 'visible', timeout: 10000 });
    await expect(
      validationPanel.getByText(/MX-RはファームウェアVer08以降でないとローカル局に設定できません/)
    ).toBeVisible();
  });

  test('drag placement keeps the existing master and imports preserve Ver07', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(async () => {
      const modulePath = '/src/store/flowStore.ts';
      const { useFlowStore } = await import(modulePath);
      const store = useFlowStore.getState();
      store.addNode(
        { x: 100, y: 100 },
        {
          id: 'RJ71GN11-T2',
          modelName: 'RJ71GN11-T2',
          deviceTypeDetailNormalized: 'マスタ・ローカルユニット'
        }
      );
    });
    await expect(page.locator('.react-flow__node')).toHaveCount(1);
    const dataTransfer = await page.evaluateHandle(() => {
      const data = new DataTransfer();
      data.setData(
        'application/x-master-only-device',
        JSON.stringify({
          id: 'MXR300-32',
          label: 'MXR300-32',
          deviceTypeDetailNormalized: 'マスタ局専用ユニット',
          image: 'devices/MXR300-32.bmp'
        })
      );
      return data;
    });
    await page
      .locator('.react-flow')
      .dispatchEvent('drop', { dataTransfer, clientX: 350, clientY: 300 });
    await expect(page.locator('.react-flow__node')).toHaveCount(2);
    await expect(page.getByRole('dialog')).not.toBeVisible();
    const result = await page.evaluate(async () => {
      const modulePath = '/src/store/flowStore.ts';
      const { useFlowStore } = await import(modulePath);
      const store = useFlowStore.getState();
      const placed = useFlowStore.getState().nodes;
      store.loadFromSerializable({
        nodes: placed.map((node: Node<FlowNodeData>) => ({
          ...node,
          data: { ...node.data, firmwareVersion: node.data.stationType === 'local' ? 7 : 30 }
        })),
        edges: [],
        version: 1,
        updatedAt: new Date().toISOString()
      });
      return { placed, imported: useFlowStore.getState().nodes };
    });
    expect(result.placed.map((node: Node<FlowNodeData>) => node.data.stationType)).toEqual([
      'master',
      'local'
    ]);
    expect(result.placed[1].data).toMatchObject({
      firmwareVersion: '08',
      deviceSpeedOptions: ['100M', '1G']
    });
    expect(result.imported[1].data.firmwareVersion).toBe(7);
  });
});
