/**
 * Empty the test database's business data in an order the foreign keys
 * allow, keeping what the system seed put there (permissions, built-in roles,
 * settings, document types). Each database suite starts from this.
 */
import type { Db } from '../src/core/db';

export async function resetDb(db: Db): Promise<void> {
  await db.idempotencyKey.deleteMany();
  await db.notification.deleteMany();
  await db.systemError.deleteMany();
  await db.systemIncident.deleteMany();
  await db.systemHeartbeat.deleteMany();
  await db.exportJob.deleteMany();
  await db.outboxEvent.deleteMany();
  await db.announcement.deleteMany();
  await db.refreshToken.deleteMany();
  await db.userDevice.deleteMany();
  await db.otpVerification.deleteMany();
  await db.retailerReassignment.deleteMany();
  await db.crateTransactionItem.deleteMany();
  await db.crateTransaction.deleteMany();
  await db.crateBalance.deleteMany();
  await db.creditApplication.deleteMany();
  await db.payment.deleteMany();
  await db.paymentIntent.deleteMany();
  await db.orderStatusHistory.deleteMany();
  await db.orderItem.deleteMany();
  await db.order.deleteMany();
  await db.orderWindowExtension.deleteMany();
  await db.distributorDocument.deleteMany();
  await db.distributorBankAccount.deleteMany();
  await db.distributorChangeRequest.deleteMany();
  await db.retailer.deleteMany();
  await db.userRole.deleteMany();
  await db.userRouteScope.deleteMany();
  await db.user.deleteMany();
  await db.distributorRoute.deleteMany();
  await db.distributor.deleteMany();
  await db.stockAdjustment.deleteMany();
  await db.grnLine.deleteMany();
  await db.grn.deleteMany();
  await db.productPrice.deleteMany();
  await db.productImage.deleteMany();
  await db.product.deleteMany();
  await db.productCategory.deleteMany();
  await db.unitOfMeasure.deleteMany();
  await db.crateType.deleteMany();
  await db.nonDeliveryDate.deleteMany();
  await db.deliveryCycle.deleteMany();
  await db.route.deleteMany();
  await db.documentCounter.deleteMany();
  await db.role.deleteMany({ where: { isSystem: false } });
  await db.appSetting.update({
    where: { key: 'otp' },
    data: {
      value: { ttlSeconds: 300, resendAfterSeconds: 30, maxSendsPerHour: 5, maxAttempts: 5 },
    },
  });
}
