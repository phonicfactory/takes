import { Component, type ReactNode } from "react";
import { arrived, leaving } from "../lib/morph";

/** Words on both of two pages travel from one to the other. A class, because only a class is told just before the old page goes. */
export class Travel extends Component<{ page: string; children: ReactNode }> {
  override getSnapshotBeforeUpdate({ page }: Travel["props"]) {
    if (page !== this.props.page) leaving(page);
    return null;
  }
  override componentDidUpdate({ page }: Travel["props"]) {
    if (page !== this.props.page) arrived(this.props.page);
  }
  override render() {
    return this.props.children;
  }
}
