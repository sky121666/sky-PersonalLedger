import type { AxiosRequestConfig } from 'axios'
import {
  getAssetTrend, getCategoryStatistics, getExportYears, getStatisticsOverview, getStatisticsTrend, getYearlyReport,
} from '@/contracts/generated/ledger'
import type {
  AssetTrend, CategoryStatistics, StatisticsOverview, StatisticsTrend, YearlyReport,
} from '@/contracts/generated/model'

export type {
  AssetTrendItem, CategoryStatisticsItem as CategoryStatItem, StatisticsTrendItem as TrendItem, YearlyReport,
} from '@/contracts/generated/model'
export type OverviewResponse = StatisticsOverview
export type CategoryStatResponse = CategoryStatistics
export type TrendResponse = StatisticsTrend
export type AssetTrendResponse = AssetTrend

export const statisticsApi = {
  async getOverview(month?: string, config?: AxiosRequestConfig): Promise<OverviewResponse> {
    const params = { ...config?.params, month }
    return (await getStatisticsOverview(params, config?.params ? { ...config, params } : config)).data
  },
  async getCategoryStats(month?: string, type?: string, config?: AxiosRequestConfig): Promise<CategoryStatResponse> {
    const params = { ...config?.params, month, type }
    return (await getCategoryStatistics(params, config?.params ? { ...config, params } : config)).data
  },
  async getTrend(month?: string, config?: AxiosRequestConfig): Promise<TrendResponse> {
    const params = { ...config?.params, month }
    return (await getStatisticsTrend(params, config?.params ? { ...config, params } : config)).data
  },
  async getAssetTrend(months?: number, config?: AxiosRequestConfig): Promise<AssetTrendResponse> {
    const params = { ...config?.params, months }
    return (await getAssetTrend(params, config?.params ? { ...config, params } : config)).data
  },
}

export const reportApi = {
  async years(config?: AxiosRequestConfig): Promise<number[]> {
    return (await getExportYears(config)).data.years ?? []
  },
  async year(year: number, config?: AxiosRequestConfig): Promise<YearlyReport> {
    return (await getYearlyReport({ year }, config)).data
  },
}
