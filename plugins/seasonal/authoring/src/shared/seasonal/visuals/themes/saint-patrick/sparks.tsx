// The four stars that luck throws off. Both scenes have them, each in its own score.
import { Fold, star } from "../../kit";
import { Cut, Part } from "../../kit/puppet/puppet";

const spark = star({ r: 3, points: 4, inner: 0.36 });

export const Sparks = ({ part }: { part: (name: string) => string }) =>
  ["spark-a", "spark-b", "spark-c", "spark-d"].map((name) => (
    <Part key={name} className={part(name)}>
      <Cut>
        <Fold tone="gold" {...spark} />
      </Cut>
    </Part>
  ));
