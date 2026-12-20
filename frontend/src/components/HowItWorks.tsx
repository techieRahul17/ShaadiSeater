import { Modal } from "./ui";

const STEPS: [string, string][] = [
  ["Check the list", "Duplicates, unknown names and missing details are caught before anything else runs."],
  ["Check it can fit", "If no plan can work, you get the exact reason instead of a guest without a chair."],
  ["Search in parallel", "Several searches start from the same first plan, and each tries thousands of swaps."],
  ["Check every rule again", "A separate check goes through the best plan guest by guest."],
  ["Save a new version", "Plans are numbered, so two people can't overwrite each other."],
];

export function HowItWorks({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="How seating works" onClose={onClose}>
      <h3>Never broken</h3>
      <p>
        No table is over capacity. Families marked to sit together share a table, and keep-apart pairs never do. Wheelchair users sit at step-free
        tables.
      </p>
      <h3>As good as possible</h3>
      <p>
        Elders and anyone who asked get a table with warmth 7 or more, away from the door. Other families are split as little as possible, and tables
        fill evenly. When guests join late, moving someone who already has a seat is the last resort.
      </p>
      <h3>When you choose Seat everyone</h3>
      <ol className="numbered">
        {STEPS.map(([title, text]) => (
          <li key={title}>
            <strong>{title}</strong>
            <span className="mut">{text}</span>
          </li>
        ))}
      </ol>
      <h3>When you ask</h3>
      <p>
        Say or type it, such as &ldquo;Seat Ramesh Chacha's family at table 10&rdquo;. Names are matched to your guest list, and if two people fit,
        you are asked which one. The change then goes through the same checks as above, and one click undoes it.
      </p>
      <p className="mut">
        It runs on AWS: API Gateway takes the request, Step Functions runs these steps on Lambda, DynamoDB keeps every version, and Amplify serves this
        site.
      </p>
    </Modal>
  );
}
