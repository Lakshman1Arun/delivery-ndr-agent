import { Global, Module } from '@nestjs/common';
import { TmsClientService } from './tms-client.service';
import { OperationLedgerService } from './operation-ledger.service';

/**
 * TMS module is registered globally: the client and the operation ledger are
 * used from several feature modules (agent, ops, eval, ndr).
 */
@Global()
@Module({
  providers: [TmsClientService, OperationLedgerService],
  exports: [TmsClientService, OperationLedgerService],
})
export class TmsModule {}
