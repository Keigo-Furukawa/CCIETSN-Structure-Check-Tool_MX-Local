// SPDX-License-Identifier: Apache-2.0
import { nanoid } from 'nanoid';
import type { Node } from 'reactflow';

import type { FlowNodeData } from '../../types/flow';
import type { ValidationResult } from '../../types/validation';
import { isMXR, supportsMXRLocalStation } from '../../utils/mxrSupport';

export function checkMXRLocalFirmware(nodes: Node<FlowNodeData>[]): ValidationResult[] {
  const hasLocal = nodes.some(node => node.data.stationType === 'local');
  return nodes.flatMap(node => {
    const { stationType, firmwareVersion } = node.data;
    if (!isMXR(node.data.modelName || node.data.label) || supportsMXRLocalStation(firmwareVersion)) {
      return [];
    }
    if (stationType !== 'local' && !(stationType === 'master' && hasLocal)) return [];
    return [{
      id: nanoid(),
      severity: 'error',
      status: 'DENY',
      message: stationType === 'local'
        ? `MX-RはファームウェアVer08以降でないとローカル局に設定できません（現在: Ver${firmwareVersion}）`
        : `MX-RはファームウェアVer08以降でないとローカル局を接続できません（現在: Ver${firmwareVersion}）`,
      nodeIds: [node.id],
      edgeIds: [],
    }];
  });
}
